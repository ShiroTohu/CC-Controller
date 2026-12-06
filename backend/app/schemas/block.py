"""Block schemas for API validation."""
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, field_validator
from pydantic_core import PydanticCustomError


BlockState = Annotated[
    dict[
        Annotated[
            str,
            StringConstraints(strict=True, min_length=1, max_length=64, pattern=r"^[a-z0-9_]+$"),
        ],
        StrictBool
        | Annotated[int, Field(strict=True, ge=-2147483648, le=2147483647)]
        | Annotated[str, StringConstraints(strict=True, max_length=128)],
    ],
    Field(max_length=64),
]
FACINGS = frozenset(("north", "south", "east", "west", "up", "down"))

PropertyKey = Annotated[
    str, StringConstraints(strict=True, min_length=1, max_length=64, pattern=r"^[a-z0-9_]+$")
]
PropertyValue = (
    StrictBool
    | Annotated[int, Field(strict=True, ge=-2147483648, le=2147483647)]
    | Annotated[str, StringConstraints(strict=True, max_length=128)]
)


class BlockPropertiesPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: Annotated[str, StringConstraints(strict=True, min_length=1, max_length=128)]
    properties: dict[PropertyKey, PropertyValue | None] = Field(min_length=1, max_length=64)


class BlockBase(BaseModel):
    """Base block schema with shared properties."""
    name: str = Field(..., min_length=1, max_length=100, description="Block type name")
    direction: str | None = Field(None, pattern="^(north|south|east|west|up|down)$", description="Block facing direction")
    state: BlockState | None = None


class BlockCreate(BlockBase):
    """Schema for creating a new block."""
    x: int = Field(..., ge=-30000000, le=30000000, description="X coordinate")
    y: int = Field(..., ge=-64, le=320, description="Y coordinate")
    z: int = Field(..., ge=-30000000, le=30000000, description="Z coordinate")
    
    @field_validator('name')
    @classmethod
    def validate_block_name(cls, block_name: str) -> str:
        """Validate that the block name is not empty after stripping."""
        if not block_name or not block_name.strip():
            raise PydanticCustomError(
                'string_pattern_mismatch',
                'Block name cannot be empty or whitespace',
            )
        return block_name.strip()

class BlockUpdate(BaseModel):
    """Schema for updating a block. All fields are optional."""
    name: str | None = Field(None, min_length=1, max_length=100)
    direction: str | None = Field(None, pattern="^(north|south|east|west|up|down)$") # TODO: Verify this is correct
    state: BlockState | None = None
    
    @field_validator('name')
    @classmethod
    def validate_block_name(cls, block_name: str | None) -> str | None:
        """Validate that the block name is not empty after stripping."""
        if block_name is not None and (not block_name or not block_name.strip()):
            raise PydanticCustomError(
                'string_pattern_mismatch',
                'Block name cannot be empty or whitespace',
            )
        return block_name.strip() if block_name else None


class BlockResponse(BlockBase):
    """Schema for block API responses."""
    x: int
    y: int
    z: int
    manual_state: BlockState | None = None
    state_revision: str | None = None
    editable: bool | None = None
    
    model_config = {"from_attributes": True}
