"""WebSocket connection manager for handling computer connections."""
import asyncio
from typing import Dict
from fastapi import WebSocket
from app.core.logging import get_logger

logger = get_logger(__name__)


class ComputerConnectionManager:
    """Manages WebSocket connections for ComputerCraft computers."""
    
    def __init__(self):
        self._active_connections: Dict[int, WebSocket] = {}
        self._lock = asyncio.Lock()
    
    async def connect(self, computer_id: int, websocket: WebSocket):
        """
        Register a new computer connection.
        
        Args:
            computer_id: The computer's ID
            websocket: The WebSocket connection
        """
        await websocket.accept()
        async with self._lock:
            self._active_connections[computer_id] = websocket
        logger.info(f"Computer {computer_id} connected. Total active: {len(self._active_connections)}")
    
    async def disconnect(self, computer_id: int, websocket: WebSocket | None = None):
        """
        Remove a computer connection.
        
        Args:
            computer_id: The computer's ID
        """
        async with self._lock:
            if websocket is not None and self._active_connections.get(computer_id) is not websocket:
                return False
            if computer_id in self._active_connections:
                del self._active_connections[computer_id]
                logger.info(f"Computer {computer_id} disconnected. Total active: {len(self._active_connections)}")
                return True
        return False
    
    def get_connection(self, computer_id: int) -> WebSocket | None:
        """
        Get a computer's WebSocket connection.
        
        Args:
            computer_id: The computer's ID
            
        Returns:
            The WebSocket connection if found, None otherwise
        """
        return self._active_connections.get(computer_id)
    
    def is_connected(self, computer_id: int) -> bool:
        """
        Check if a computer is currently connected.
        
        Args:
            computer_id: The computer's ID
            
        Returns:
            True if connected, False otherwise
        """
        return computer_id in self._active_connections
    
    def get_active_ids(self) -> list[int]:
        """
        Get list of all connected computer IDs.
        
        Returns:
            List of computer IDs
        """
        return list(self._active_connections.keys())
    
    def get_connection_count(self) -> int:
        """
        Get the number of active connections.
        
        Returns:
            Number of active connections
        """
        return len(self._active_connections)
    
    async def send_to_computer(self, computer_id: int, message: str):
        """
        Send a message to a specific computer.
        
        Args:
            computer_id: The computer's ID
            message: The message to send
            
        Raises:
            ValueError: If computer is not connected
            Exception: If sending fails
        """
        websocket = self.get_connection(computer_id)
        if not websocket:
            raise ValueError(f"Computer {computer_id} is not connected")
        
        try:
            await websocket.send_text(message)
            logger.debug(f"Sent message to computer {computer_id}: {message}")
        except Exception as e:
            logger.error(f"Failed to send message to computer {computer_id}: {e}")
            # Remove the connection if it's dead
            await self.disconnect(computer_id, websocket)
            raise
    
    async def broadcast(self, message: str, exclude: list[int] | None = None):
        """
        Broadcast a message to all connected computers.
        
        Args:
            message: The message to broadcast
            exclude: Optional list of computer IDs to exclude
        """
        exclude = exclude or []
        failed_ids = []
        
        for computer_id, websocket in self._active_connections.items():
            if computer_id in exclude:
                continue
            
            try:
                await websocket.send_text(message)
            except Exception as e:
                logger.error(f"Failed to broadcast to computer {computer_id}: {e}")
                failed_ids.append(computer_id)
        
        # Clean up failed connections
        for computer_id in failed_ids:
            await self.disconnect(computer_id)


# Global singleton instance
computer_manager = ComputerConnectionManager()
