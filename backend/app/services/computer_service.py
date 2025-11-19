"""Computer service containing business logic for computer operations."""
from datetime import datetime
from sqlmodel import Session, select
from fastapi import HTTPException, status

from app.models.computers import Computer
from app.models.blocks import Block
from app.schemas.computer import ComputerCreate, ComputerUpdate
from app.websockets.manager import computer_manager
from app.core.logging import get_logger

logger = get_logger(__name__)


class ComputerService:
    """Service for handling computer-related business logic."""
    
    def __init__(self, session: Session):
        self.session = session
    
    def get_all_computers(self) -> list[Computer]:
        """
        Get all registered computers.
        
        Returns:
            List of all computers
        """
        logger.debug("Fetching all computers")
        computers = self.session.exec(select(Computer)).all()
        return computers
    
    def get_computer_by_id(self, computer_id: int) -> Computer | None:
        """
        Get a specific computer by ID.
        
        Args:
            computer_id: Computer ID
            
        Returns:
            Computer if found, None otherwise
        """
        logger.debug(f"Fetching computer {computer_id}")
        computer = self.session.get(Computer, computer_id)
        return computer
    
    def get_active_computers(self) -> list[Computer]:
        """
        Get only currently connected computers.
        
        Returns:
            List of active computers
        """
        logger.debug("Fetching active computers")
        statement = select(Computer).where(Computer.online == True)
        computers = self.session.exec(statement).all()
        return computers
    
    def create_computer(self, computer_data: ComputerCreate) -> Computer:
        """
        Register a new computer.
        
        Args:
            computer_data: Computer creation data
            
        Returns:
            Created computer
            
        Raises:
            HTTPException: If a computer or block already exists at these coordinates
        """
        logger.debug(f"Creating computer with label '{computer_data.label}'")
        
        # Check if a block already exists at these coordinates
        existing_block = self.session.exec(
            select(Block).where(
                Block.x == computer_data.x,
                Block.y == computer_data.y,
                Block.z == computer_data.z
            )
        ).first()
        
        if existing_block:
            logger.warning(
                f"Block already exists at coordinates ({computer_data.x}, "
                f"{computer_data.y}, {computer_data.z})"
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A block already exists at coordinates "
                       f"({computer_data.x}, {computer_data.y}, {computer_data.z})"
            )
        
        # Check if a computer already exists at these coordinates
        existing = self.session.exec(
            select(Computer).where(
                Computer.x == computer_data.x,
                Computer.y == computer_data.y,
                Computer.z == computer_data.z
            )
        ).first()
        
        if existing:
            logger.warning(
                f"Computer already exists at coordinates ({computer_data.x}, "
                f"{computer_data.y}, {computer_data.z})"
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A computer already exists at coordinates "
                       f"({computer_data.x}, {computer_data.y}, {computer_data.z})"
            )
        
        computer = Computer(**computer_data.model_dump())
        self.session.add(computer)
        self.session.commit()
        self.session.refresh(computer)
        
        logger.info(f"Created computer {computer.id} with label '{computer.label}'")
        return computer
    
    def update_computer(self, computer_id: int, computer_data: ComputerUpdate) -> Computer:
        """
        Update a computer's information.
        
        Args:
            computer_id: Computer ID
            computer_data: Computer update data
            
        Returns:
            Updated computer
            
        Raises:
            HTTPException: If computer not found or coordinates already occupied
        """
        logger.debug(f"Updating computer {computer_id}")
        
        computer = self.session.get(Computer, computer_id)
        if not computer:
            logger.warning(f"Computer {computer_id} not found")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Computer {computer_id} not found"
            )
        
        # Update only provided fields
        update_data = computer_data.model_dump(exclude_unset=True)
        
        # Check if coordinates are being updated and if they conflict
        if any(key in update_data for key in ['x', 'y', 'z']):
            # Get the new coordinates (use existing values for unset fields)
            new_x = update_data.get('x', computer.x)
            new_y = update_data.get('y', computer.y)
            new_z = update_data.get('z', computer.z)
            
            # Check if a block exists at these coordinates
            existing_block = self.session.exec(
                select(Block).where(
                    Block.x == new_x,
                    Block.y == new_y,
                    Block.z == new_z
                )
            ).first()
            
            if existing_block:
                logger.warning(
                    f"Block already exists at coordinates "
                    f"({new_x}, {new_y}, {new_z})"
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"A block already exists at coordinates ({new_x}, {new_y}, {new_z})"
                )
            
            # Check if another computer exists at these coordinates
            existing = self.session.exec(
                select(Computer).where(
                    Computer.x == new_x,
                    Computer.y == new_y,
                    Computer.z == new_z,
                    Computer.id != computer_id  # Exclude the current computer
                )
            ).first()
            
            if existing:
                logger.warning(
                    f"Computer {existing.id} already exists at coordinates "
                    f"({new_x}, {new_y}, {new_z})"
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"A computer already exists at coordinates ({new_x}, {new_y}, {new_z})"
                )
        
        for key, value in update_data.items():
            setattr(computer, key, value)
        
        self.session.add(computer)
        self.session.commit()
        self.session.refresh(computer)
        
        logger.info(f"Updated computer {computer_id}")
        return computer
    
    def delete_computer(self, computer_id: int) -> None:
        """
        Delete a computer.
        
        Args:
            computer_id: Computer ID
            
        Raises:
            HTTPException: If computer not found
        """
        logger.debug(f"Deleting computer {computer_id}")
        
        computer = self.session.get(Computer, computer_id)
        if not computer:
            logger.warning(f"Computer {computer_id} not found")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Computer {computer_id} not found"
            )
        
        self.session.delete(computer)
        self.session.commit()
        
        logger.info(f"Deleted computer {computer_id}")
    
    async def execute_command(self, computer_id: int, command: str) -> dict:
        """
        Execute a command on a computer.
        
        Business Rules:
        - Computer must be registered in database
        - Computer must be online (connected via WebSocket)
        - Command must not be empty
        - Update last_online timestamp after successful execution
        
        Args:
            computer_id: Computer ID
            command: Lua command to execute
            
        Returns:
            Execution result
            
        Raises:
            HTTPException: If validation fails or execution fails
        """
        logger.debug(f"Executing command on computer {computer_id}: {command}")
        
        # Check if computer exists in database
        computer = self.session.get(Computer, computer_id)
        if not computer:
            logger.warning(f"Computer {computer_id} not registered")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Computer {computer_id} is not registered"
            )
        
        # Check if computer is online
        if not computer_manager.is_connected(computer_id):
            logger.warning(f"Computer {computer_id} is not connected")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Computer {computer_id} is not connected"
            )
        
        # Validate command
        if not command or not command.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Command cannot be empty"
            )
        
        # Execute command
        try:
            await computer_manager.send_to_computer(computer_id, command)
            
            # Update last_online timestamp
            computer.last_online = datetime.now()
            computer.online = True
            self.session.add(computer)
            self.session.commit()
            
            logger.info(f"Executed command on computer {computer_id}")
            return {
                "status": "success",
                "computer_id": computer_id,
                "command": command
            }
        except Exception as e:
            logger.error(f"Failed to execute command on computer {computer_id}: {e}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to execute command: {str(e)}"
            )
    
    def get_connection_stats(self) -> dict:
        """
        Get statistics about computer connections.
        
        Returns:
            Connection statistics
        """
        all_computers = self.session.exec(select(Computer)).all()
        online_computers = [c for c in all_computers if c.online]
        
        return {
            "total": len(all_computers),
            "online": len(online_computers),
            "offline": len(all_computers) - len(online_computers)
        }

