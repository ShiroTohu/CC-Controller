import { useState } from 'react'
import { IconCube, IconLock, IconLockOpen, IconPick, IconPlug } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'
import { deviceName, EXPLORER_ROW_HEIGHT } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'

// CC: Tweaked doesn't expose the server's turtle upgrade registry to Lua.
const diamondTools = new Set([
  'minecraft:diamond_axe',
  'minecraft:diamond_hoe',
  'minecraft:diamond_pickaxe',
  'minecraft:diamond_shovel',
  'minecraft:diamond_sword'
])

const peripheralUpgrades = new Set([
  'computercraft:wireless_modem_normal',
  'computercraft:wireless_modem_advanced',
  'computercraft:speaker',
  'minecraft:crafting_table',
  // Advanced Peripherals 0.7 and 0.8 items registered as turtle upgrades.
  'advancedperipherals:block_reader',
  'advancedperipherals:chat_box',
  'advancedperipherals:chunk_controller',
  'advancedperipherals:end_automata_core',
  'advancedperipherals:environment_detector',
  'advancedperipherals:geo_scanner',
  'advancedperipherals:husbandry_automata_core',
  'advancedperipherals:overpowered_end_automata_core',
  'advancedperipherals:overpowered_husbandry_automata_core',
  'advancedperipherals:overpowered_weak_automata_core',
  'advancedperipherals:player_detector',
  'advancedperipherals:weak_automata_core'
])

const equipmentSides = ['left', 'right'] as const
const upgradeDragType = 'application/x-cc-turtle-upgrade'

function upgradeIcon(name: string): typeof IconCube | undefined {
  if (diamondTools.has(name)) return IconPick
  if (peripheralUpgrades.has(name)) return IconPlug
  return undefined
}

export function TurtleInventory({
  computer,
  status,
  canLock,
  worldId,
  dimension
}: {
  computer: ComputerData
  status: StreamStatus
  canLock: boolean
  worldId: number
  dimension: string
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [dragged, setDragged] = useState<{ slot: number; item: string } | null>(null)
  const equipmentRequest = useAuthRequest()
  const online = status === 'live' && computer.online
  const equipped = online ? computer.equipped : undefined
  const inventory = online ? computer.inventory : undefined
  const slots = Object.entries(inventory ?? {})
  const query = search.trim().toLowerCase()
  const matches = slots
    .filter(([, item]) => item.name.includes(query))
    .map(([slot, item]) => {
      const icon = upgradeIcon(item.name)
      return { slot, item, upgrade: Boolean(icon), Icon: icon ?? IconCube }
    })
  const groups = [
    {
      label: 'Equippable upgrades',
      entries: matches.filter((row) => row.upgrade),
      upgrade: true
    },
    {
      label: 'Inventory items',
      entries: matches.filter((row) => !row.upgrade),
      upgrade: false
    }
  ]
  const locks = computer.equipment_locks
  const canEquip =
    canLock &&
    online &&
    computer.equipment_equip === true &&
    computer.program_status === 'idle' &&
    !equipmentRequest.pending
  const canDrag = canEquip && equipmentSides.some((side) => !locks?.[side])
  const requestEquipment = (action: 'lock' | 'equip', body: object): void => {
    const scope = new URLSearchParams({ world_id: String(worldId), dimension })
    void equipmentRequest.run(async () => {
      await api(`/computers/${computer.id}/equipment-${action}?${scope}`, 'POST', body)
    })
  }

  return (
    <section className="turtle-inventory" aria-label="Turtle inventory">
      <header>
        <strong>Turtle inventory</strong>
      </header>
      {online && (
        <div className="turtle-inventory-group" data-equipped>
          <h3>Equipped items</h3>
          {equipped ? (
            <ul aria-label="Equipped items">
              {equipmentSides.map((side) => {
                const name = equipped[side]
                const Icon = upgradeIcon(name ?? '') ?? IconCube
                const locked = locks?.[side] === true
                const dropTarget = canEquip && !locked && dragged !== null
                const lockLabel = `${locked ? 'Unlock' : 'Lock'} ${side} equipment`
                const LockIcon = locked ? IconLock : IconLockOpen
                return (
                  <li
                    key={side}
                    style={{ height: EXPLORER_ROW_HEIGHT }}
                    data-equipment-side={side}
                    data-drop-target={dropTarget || undefined}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes(upgradeDragType)) return
                      // The device tree's drag backend also listens at window level.
                      event.stopPropagation()
                      if (!dropTarget) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                    }}
                    onDrop={(event) => {
                      if (!event.dataTransfer.types.includes(upgradeDragType)) return
                      event.stopPropagation()
                      if (
                        !dropTarget ||
                        !dragged ||
                        event.dataTransfer.getData(upgradeDragType) !== String(dragged.slot)
                      )
                        return
                      event.preventDefault()
                      setDragged(null)
                      requestEquipment('equip', {
                        side,
                        ...dragged,
                        expected_equipped: name ?? null
                      })
                    }}
                  >
                    <small>{side === 'left' ? 'Left' : 'Right'}</small>
                    <Icon size={18} stroke={1.5} aria-hidden="true" />
                    <span title={name}>{name ?? 'Empty'}</span>
                    {(name || locked) && (
                      <button
                        type="button"
                        aria-label={lockLabel}
                        aria-pressed={locked}
                        disabled={!canLock || !locks || equipmentRequest.pending}
                        title={
                          !locks
                            ? 'Update the turtle controller to enable equipment locks'
                            : canLock
                              ? lockLabel
                              : 'Only the turtle owner can change equipment locks'
                        }
                        onClick={() =>
                          requestEquipment('lock', { side, locked: !locked, item: name })
                        }
                      >
                        <LockIcon size={16} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p>Equipment reports require CC: Tweaked 1.116.0 or newer and an updated controller.</p>
          )}
          {canLock && equipped && computer.equipment_equip === true && (
            <small>Drag an upgrade onto an unlocked side while the turtle is idle.</small>
          )}
          {equipmentRequest.error && <p role="alert">{equipmentRequest.error}</p>}
        </div>
      )}
      <input
        type="search"
        aria-label="Search inventory"
        placeholder="Search inventory…"
        value={search}
        maxLength={200}
        disabled={!slots.length && !search}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      {inventory ? (
        <>
          <small role="status">{slots.length} of 16 slots used</small>
          {matches.length > 0 ? (
            groups
              .filter((group) => group.entries.length > 0)
              .map(({ label, entries, upgrade }) => (
                <div className="turtle-inventory-group" key={label}>
                  <h3>{label}</h3>
                  <ul aria-label={label} data-upgrade={upgrade || undefined}>
                    {entries.map(({ slot, item, Icon }) => (
                      <li
                        key={slot}
                        style={{ height: EXPLORER_ROW_HEIGHT }}
                        draggable={upgrade && canDrag}
                        onDragStart={(event) => {
                          if (!upgrade || !canDrag) return
                          event.dataTransfer.setData(upgradeDragType, slot)
                          event.dataTransfer.effectAllowed = 'move'
                          setDragged({ slot: Number(slot), item: item.name })
                        }}
                        onDragEnd={() => setDragged(null)}
                      >
                        <small>Slot {slot}</small>
                        <Icon size={18} stroke={1.5} aria-hidden="true" />
                        <span title={item.name}>{item.name}</span>
                        <small>×{item.count.toLocaleString()}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
          ) : (
            <p>{slots.length ? 'No matching items.' : 'Inventory is empty.'}</p>
          )}
        </>
      ) : (
        <p>
          {online
            ? `Waiting for an inventory report from ${deviceName(computer)}. If it does not arrive, update the turtle controller.`
            : `Connect ${deviceName(computer)} to view its inventory.`}
        </p>
      )}
    </section>
  )
}
