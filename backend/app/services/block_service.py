"""Block service containing business logic for block operations."""
from sqlmodel import Session, select
from fastapi import HTTPException, status

from app.models.blocks import Block
from app.models.computers import Computer
from app.schemas.block import BlockCreate, BlockUpdate
from app.core.logging import get_logger

logger = get_logger(__name__)


class BlockService:
    """Service for handling block-related business logic."""
    
    def __init__(self, session: Session):
        self.session = session
    
    def get_all_blocks(self) -> list[Block]:
        """
        Get all blocks from the map.
        
        Returns:
            List of all blocks
        """
        logger.debug("Fetching all blocks")
        return self.session.exec(select(Block)).all()
    
    def get_block_by_position(self, x: int, y: int, z: int) -> Block | None:
        """
        Get a specific block by its coordinates.
        
        Args:
            x: X coordinate
            y: Y coordinate
            z: Z coordinate
            
        Returns:
            Block if found, None otherwise
        """
        logger.debug(f"Fetching block at ({x}, {y}, {z})")
        statement = select(Block).where(
            Block.x == x,
            Block.y == y,
            Block.z == z
        )
        return self.session.exec(statement).first()
    
    def create_block(self, block_data: BlockCreate) -> Block:
        """
        Create a new block with validation.
        
        Business Rules:
        - Block position must be unique
        - Block name cannot be empty
        - Cannot place a block where a computer exists
        
        Args:
            block_data: Block creation data
            
        Returns:
            Created block
            
        Raises:
            HTTPException: If validation fails or block already exists
        """
        logger.debug(f"Creating block at ({block_data.x}, {block_data.y}, {block_data.z})")
        
        # Check if a computer already exists at these coordinates
        existing_computer = self.session.exec(
            select(Computer).where(
                Computer.x == block_data.x,
                Computer.y == block_data.y,
                Computer.z == block_data.z
            )
        ).first()
        
        if existing_computer:
            logger.warning(
                f"Computer {existing_computer.id} already exists at coordinates "
                f"({block_data.x}, {block_data.y}, {block_data.z})"
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A computer already exists at coordinates "
                       f"({block_data.x}, {block_data.y}, {block_data.z})"
            )
        
        # Check if block already exists
        existing = self.get_block_by_position(block_data.x, block_data.y, block_data.z)
        if existing:
            logger.warning(f"Block already exists at ({block_data.x}, {block_data.y}, {block_data.z})")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Block already exists at ({block_data.x}, {block_data.y}, {block_data.z})"
            )
        
        # Create new block
        block = Block(**block_data.model_dump())
        self.session.add(block)
        self.session.commit()
        self.session.refresh(block)
        
        logger.info(f"Created block '{block.name}' at ({block.x}, {block.y}, {block.z})")
        return block
    
    def update_block(self, x: int, y: int, z: int, block_data: BlockUpdate) -> Block:
        """
        Update an existing block.
        
        Args:
            x: X coordinate
            y: Y coordinate
            z: Z coordinate
            block_data: Block update data
            
        Returns:
            Updated block
            
        Raises:
            HTTPException: If block not found
        """
        logger.debug(f"Updating block at ({x}, {y}, {z})")
        
        block = self.get_block_by_position(x, y, z)
        if not block:
            logger.warning(f"Block not found at ({x}, {y}, {z})")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Block not found at ({x}, {y}, {z})"
            )
        
        # Update only provided fields
        update_data = block_data.model_dump(exclude_unset=True)
        for key, value in update_data.items():
            setattr(block, key, value)
        
        self.session.add(block)
        self.session.commit()
        self.session.refresh(block)
        
        logger.info(f"Updated block at ({x}, {y}, {z})")
        return block
    
    def delete_block(self, x: int, y: int, z: int) -> None:
        """
        Delete a block.
        
        Args:
            x: X coordinate
            y: Y coordinate
            z: Z coordinate
            
        Raises:
            HTTPException: If block not found
        """
        logger.debug(f"Deleting block at ({x}, {y}, {z})")
        
        block = self.get_block_by_position(x, y, z)
        if not block:
            logger.warning(f"Block not found at ({x}, {y}, {z})")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Block not found at ({x}, {y}, {z})"
            )
        
        self.session.delete(block)
        self.session.commit()
        
        logger.info(f"Deleted block at ({x}, {y}, {z})")

