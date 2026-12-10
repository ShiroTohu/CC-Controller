"""Wire protocol for turtle telemetry. Identity comes from the connection."""

from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field
from app.schemas.program import ProgramState

FuelValue = (
    Annotated[int, Field(strict=True, ge=0, le=1000000000)] | Literal["unlimited"]
)


class PositionMessage(BaseModel):
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-2048, le=2048)
    z: int = Field(strict=True, ge=-30000000, le=30000000)
    direction: Literal["north", "east", "south", "west"]
    # Live rendering hint measured on-device; never used for identity or movement.
    turn_duration_ms: int | None = Field(default=None, strict=True, ge=1, le=60000)
    fuel: FuelValue | None = None
    program_status: ProgramState | None = None
    update_available: bool | None = Field(default=None, strict=True)
    game_time: float | None = Field(
        default=None, strict=True, ge=0, lt=24, allow_inf_nan=False
    )


ItemName = Annotated[
    str, Field(strict=True, max_length=256, pattern=r"^[a-z0-9_.-]+:[a-z0-9_/.-]+$")
]


class InventoryItem(BaseModel):
    name: ItemName
    count: int = Field(strict=True, ge=1, le=2147483647)


InventorySlot = Annotated[str, Field(pattern=r"^(?:[1-9]|1[0-6])$")]
EquipmentSide = Literal["left", "right"]


class EquipmentLockRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    side: EquipmentSide
    locked: bool = Field(strict=True)
    item: ItemName | None = None


class EquipmentEquipRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    side: EquipmentSide
    slot: int = Field(strict=True, ge=1, le=16)
    item: ItemName
    expected_equipped: ItemName | None


class AutoRefuelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = Field(strict=True)


class TurtleTelemetry(PositionMessage):
    terminal_ready: bool | None = Field(default=None, strict=True)
    auto_refuel: bool | None = Field(default=None, strict=True)
    inventory: dict[InventorySlot, InventoryItem] | None = None
    equipped: dict[EquipmentSide, ItemName] | None = None
    geo_scanner_equipped: bool | None = Field(default=None, strict=True)
    equipment_locks: dict[EquipmentSide, Annotated[bool, Field(strict=True)]] | None = (
        None
    )


class RegisterMessage(TurtleTelemetry):
    terminal_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    equipment_equip: bool | None = Field(default=None, strict=True)
    gps_config_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    update_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    manual_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    mining_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    build_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    stationary_scan: int | None = Field(default=None, strict=True, ge=1, le=1)
    stationary_scan_runs: int | None = Field(default=None, strict=True, ge=1, le=1)
    stationary_scan_full: int | None = Field(default=None, strict=True, ge=1, le=1)
    stationary_scan_manual_control: int | None = Field(
        default=None, strict=True, ge=1, le=1
    )
    filesystem: int | None = Field(default=None, strict=True, ge=1, le=1)
    file_read: int | None = Field(default=None, strict=True, ge=1, le=1)
    file_edit: int | None = Field(default=None, strict=True, ge=1, le=1)
    program_control: int | None = Field(default=None, strict=True, ge=1, le=1)
    label: str = Field(default="", max_length=100)
    type: Literal["turtle", "computer", "pocket", "gps"] = "turtle"


class LogMessage(BaseModel):
    level: Literal["debug", "info", "warning", "error"] = "info"
    message: str = Field(min_length=1, max_length=1024)
