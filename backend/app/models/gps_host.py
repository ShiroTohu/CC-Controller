from sqlmodel import SQLModel, Field


class GPSHost(SQLModel, table=True):
    computer_id: int = Field(
        primary_key=True, foreign_key="computer.id", ondelete="CASCADE"
    )
    center_x: int
    center_y: int
    center_z: int
    role: str
