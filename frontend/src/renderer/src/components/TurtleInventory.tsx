import { useState } from 'react'
import { IconCube, IconPlug } from '@tabler/icons-react'
import type { StreamStatus } from '../hooks/useWorldStream'
import { deviceName, EXPLORER_ROW_HEIGHT } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'

// CC: Tweaked doesn't expose the server's turtle upgrade registry to Lua.
const builtInPeripherals = new Set([
  'computercraft:wireless_modem_normal',
  'computercraft:wireless_modem_advanced',
  'computercraft:speaker',
  'minecraft:crafting_table'
])

export function TurtleInventory({
  computer,
  status
}: {
  computer: ComputerData
  status: StreamStatus
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const online = status === 'live' && computer.online
  const inventory = online ? computer.inventory : undefined
  const slots = Object.entries(inventory ?? {})
  const query = search.trim().toLowerCase()
  const matches = slots.filter(([, item]) => item.name.includes(query))
  const groups = [
    {
      label: 'Equippable peripherals',
      entries: matches.filter(([, item]) => builtInPeripherals.has(item.name)),
      Icon: IconPlug,
      peripheral: true
    },
    {
      label: 'Inventory items',
      entries: matches.filter(([, item]) => !builtInPeripherals.has(item.name)),
      Icon: IconCube,
      peripheral: false
    }
  ]

  return (
    <section className="turtle-inventory" aria-label="Turtle inventory">
      <header>
        <strong>Turtle inventory</strong>
      </header>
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
              .map(({ label, entries, Icon, peripheral }) => (
                <div className="turtle-inventory-group" key={label}>
                  <h3>{label}</h3>
                  <ul aria-label={label} data-peripheral={peripheral || undefined}>
                    {entries.map(([slot, item]) => (
                      <li key={slot} style={{ height: EXPLORER_ROW_HEIGHT }}>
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
