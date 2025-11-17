"""Tests for WebSocket connection manager."""
import asyncio
import pytest
from unittest.mock import AsyncMock, Mock
from fastapi import WebSocket

from app.websockets.manager import ComputerConnectionManager


@pytest.fixture
def manager():
    """Create a fresh manager instance for each test."""
    return ComputerConnectionManager()


@pytest.fixture
def mock_websocket():
    """Create a mock WebSocket."""
    ws = Mock(spec=WebSocket)
    ws.accept = AsyncMock()
    ws.send_text = AsyncMock()
    return ws


@pytest.fixture
def multiple_mock_websockets():
    """Create multiple mock WebSockets."""
    websockets = []
    for _ in range(3):
        ws = Mock(spec=WebSocket)
        ws.accept = AsyncMock()
        ws.send_text = AsyncMock()
        websockets.append(ws)
    return websockets


class TestConnect:
    """Tests for the connect method."""
    
    def test_connect_single_computer(self, manager, mock_websocket):
        """Test connecting a single computer."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            
            assert manager.is_connected(computer_id)
            assert manager.get_connection_count() == 1
            assert computer_id in manager.get_active_ids()
            mock_websocket.accept.assert_called_once()
        
        asyncio.run(run_test())
    
    def test_connect_multiple_computers(self, manager, multiple_mock_websockets):
        """Test connecting multiple computers."""
        async def run_test():
            computer_ids = [1, 2, 3]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            assert manager.get_connection_count() == 3
            for computer_id in computer_ids:
                assert manager.is_connected(computer_id)
                assert computer_id in manager.get_active_ids()
        
        asyncio.run(run_test())
    
    def test_connect_same_id_overwrites(self, manager, mock_websocket):
        """Test that connecting with same ID overwrites the connection."""
        async def run_test():
            computer_id = 1
            first_ws = Mock(spec=WebSocket)
            first_ws.accept = AsyncMock()
            second_ws = Mock(spec=WebSocket)
            second_ws.accept = AsyncMock()
            
            await manager.connect(computer_id, first_ws)
            await manager.connect(computer_id, second_ws)
            
            assert manager.get_connection_count() == 1
            assert manager.get_connection(computer_id) == second_ws
        
        asyncio.run(run_test())


class TestDisconnect:
    """Tests for the disconnect method."""
    
    def test_disconnect_existing_computer(self, manager, mock_websocket):
        """Test disconnecting an existing computer."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            assert manager.is_connected(computer_id)
            
            await manager.disconnect(computer_id)
            assert not manager.is_connected(computer_id)
            assert manager.get_connection_count() == 0
        
        asyncio.run(run_test())
    
    def test_disconnect_non_existent_computer(self, manager):
        """Test disconnecting a computer that's not connected (should not raise error)."""
        async def run_test():
            computer_id = 999
            
            # Should not raise an exception
            await manager.disconnect(computer_id)
            assert not manager.is_connected(computer_id)
        
        asyncio.run(run_test())
    
    def test_disconnect_one_of_many(self, manager, multiple_mock_websockets):
        """Test disconnecting one computer while others remain connected."""
        async def run_test():
            computer_ids = [1, 2, 3]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.disconnect(2)
            
            assert not manager.is_connected(2)
            assert manager.is_connected(1)
            assert manager.is_connected(3)
            assert manager.get_connection_count() == 2
        
        asyncio.run(run_test())


class TestGetConnection:
    """Tests for the get_connection method."""
    
    def test_get_connection_existing(self, manager, mock_websocket):
        """Test getting an existing connection."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            
            connection = manager.get_connection(computer_id)
            assert connection == mock_websocket
        
        asyncio.run(run_test())
    
    def test_get_connection_non_existent(self, manager):
        """Test getting a non-existent connection returns None."""
        computer_id = 999
        
        connection = manager.get_connection(computer_id)
        assert connection is None


class TestIsConnected:
    """Tests for the is_connected method."""
    
    def test_is_connected_true(self, manager, mock_websocket):
        """Test is_connected returns True for connected computer."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            
            assert manager.is_connected(computer_id) is True
        
        asyncio.run(run_test())
    
    def test_is_connected_false(self, manager):
        """Test is_connected returns False for non-connected computer."""
        computer_id = 999
        
        assert manager.is_connected(computer_id) is False
    
    def test_is_connected_after_disconnect(self, manager, mock_websocket):
        """Test is_connected returns False after disconnecting."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            await manager.disconnect(computer_id)
            
            assert manager.is_connected(computer_id) is False
        
        asyncio.run(run_test())


class TestGetActiveIds:
    """Tests for the get_active_ids method."""
    
    def test_get_active_ids_empty(self, manager):
        """Test get_active_ids returns empty list when no connections."""
        active_ids = manager.get_active_ids()
        
        assert active_ids == []
        assert isinstance(active_ids, list)
    
    def test_get_active_ids_single(self, manager, mock_websocket):
        """Test get_active_ids with single connection."""
        async def run_test():
            computer_id = 42
            
            await manager.connect(computer_id, mock_websocket)
            
            active_ids = manager.get_active_ids()
            assert active_ids == [42]
        
        asyncio.run(run_test())
    
    def test_get_active_ids_multiple(self, manager, multiple_mock_websockets):
        """Test get_active_ids with multiple connections."""
        async def run_test():
            computer_ids = [1, 5, 10]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            active_ids = manager.get_active_ids()
            assert set(active_ids) == set(computer_ids)
            assert len(active_ids) == 3
        
        asyncio.run(run_test())
    
    def test_get_active_ids_after_disconnect(self, manager, multiple_mock_websockets):
        """Test get_active_ids after disconnecting some computers."""
        async def run_test():
            computer_ids = [1, 2, 3]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.disconnect(2)
            
            active_ids = manager.get_active_ids()
            assert set(active_ids) == {1, 3}
        
        asyncio.run(run_test())


class TestGetConnectionCount:
    """Tests for the get_connection_count method."""
    
    def test_get_connection_count_empty(self, manager):
        """Test get_connection_count returns 0 when no connections."""
        assert manager.get_connection_count() == 0
    
    def test_get_connection_count_single(self, manager, mock_websocket):
        """Test get_connection_count with single connection."""
        async def run_test():
            await manager.connect(1, mock_websocket)
            
            assert manager.get_connection_count() == 1
        
        asyncio.run(run_test())
    
    def test_get_connection_count_multiple(self, manager, multiple_mock_websockets):
        """Test get_connection_count with multiple connections."""
        async def run_test():
            for i, ws in enumerate(multiple_mock_websockets, start=1):
                await manager.connect(i, ws)
            
            assert manager.get_connection_count() == 3
        
        asyncio.run(run_test())
    
    def test_get_connection_count_after_disconnect(self, manager, multiple_mock_websockets):
        """Test get_connection_count after disconnecting."""
        async def run_test():
            for i, ws in enumerate(multiple_mock_websockets, start=1):
                await manager.connect(i, ws)
            
            await manager.disconnect(2)
            
            assert manager.get_connection_count() == 2
        
        asyncio.run(run_test())


class TestSendToComputer:
    """Tests for the send_to_computer method."""
    
    def test_send_to_computer_success(self, manager, mock_websocket):
        """Test sending a message to a connected computer."""
        async def run_test():
            computer_id = 1
            message = "Hello computer!"
            
            await manager.connect(computer_id, mock_websocket)
            await manager.send_to_computer(computer_id, message)
            
            mock_websocket.send_text.assert_called_once_with(message)
        
        asyncio.run(run_test())
    
    def test_send_to_computer_not_connected(self, manager):
        """Test sending to a non-connected computer raises ValueError."""
        async def run_test():
            computer_id = 999
            message = "Hello"
            
            with pytest.raises(ValueError, match=f"Computer {computer_id} is not connected"):
                await manager.send_to_computer(computer_id, message)
        
        asyncio.run(run_test())
    
    def test_send_to_computer_send_fails(self, manager, mock_websocket):
        """Test that send failure disconnects the computer."""
        async def run_test():
            computer_id = 1
            message = "Hello"
            
            # Make send_text raise an exception
            mock_websocket.send_text.side_effect = Exception("Connection error")
            
            await manager.connect(computer_id, mock_websocket)
            
            with pytest.raises(Exception, match="Connection error"):
                await manager.send_to_computer(computer_id, message)
            
            # Computer should be disconnected after failed send
            assert not manager.is_connected(computer_id)
        
        asyncio.run(run_test())
    
    def test_send_to_computer_multiple_messages(self, manager, mock_websocket):
        """Test sending multiple messages to the same computer."""
        async def run_test():
            computer_id = 1
            messages = ["Message 1", "Message 2", "Message 3"]
            
            await manager.connect(computer_id, mock_websocket)
            
            for message in messages:
                await manager.send_to_computer(computer_id, message)
            
            assert mock_websocket.send_text.call_count == 3
        
        asyncio.run(run_test())


class TestBroadcast:
    """Tests for the broadcast method."""
    
    def test_broadcast_to_all(self, manager, multiple_mock_websockets):
        """Test broadcasting to all connected computers."""
        async def run_test():
            computer_ids = [1, 2, 3]
            message = "Broadcast message"
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message)
            
            for ws in multiple_mock_websockets:
                ws.send_text.assert_called_once_with(message)
        
        asyncio.run(run_test())
    
    def test_broadcast_with_exclude(self, manager, multiple_mock_websockets):
        """Test broadcasting with excluded computers."""
        async def run_test():
            computer_ids = [1, 2, 3]
            message = "Broadcast message"
            exclude = [2]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message, exclude=exclude)
            
            # Computer 1 and 3 should receive message
            multiple_mock_websockets[0].send_text.assert_called_once_with(message)
            multiple_mock_websockets[2].send_text.assert_called_once_with(message)
            
            # Computer 2 should not receive message
            multiple_mock_websockets[1].send_text.assert_not_called()
        
        asyncio.run(run_test())
    
    def test_broadcast_to_empty_manager(self, manager):
        """Test broadcasting when no computers are connected."""
        async def run_test():
            message = "Broadcast message"
            
            # Should not raise an error
            await manager.broadcast(message)
        
        asyncio.run(run_test())
    
    def test_broadcast_with_failed_send(self, manager, multiple_mock_websockets):
        """Test that broadcast continues after a failed send and disconnects failed computer."""
        async def run_test():
            computer_ids = [1, 2, 3]
            message = "Broadcast message"
            
            # Make computer 2's send fail
            multiple_mock_websockets[1].send_text.side_effect = Exception("Connection error")
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message)
            
            # All should have received the send attempt
            for ws in multiple_mock_websockets:
                ws.send_text.assert_called_once_with(message)
            
            # Computer 2 should be disconnected
            assert not manager.is_connected(2)
            assert manager.is_connected(1)
            assert manager.is_connected(3)
            assert manager.get_connection_count() == 2
        
        asyncio.run(run_test())
    
    def test_broadcast_exclude_multiple(self, manager, multiple_mock_websockets):
        """Test broadcasting with multiple excluded computers."""
        async def run_test():
            computer_ids = [1, 2, 3, 4]
            message = "Broadcast message"
            exclude = [2, 4]
            
            # Add a 4th websocket
            ws4 = Mock(spec=WebSocket)
            ws4.accept = AsyncMock()
            ws4.send_text = AsyncMock()
            all_ws = multiple_mock_websockets + [ws4]
            
            for computer_id, ws in zip(computer_ids, all_ws):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message, exclude=exclude)
            
            # Only computers 1 and 3 should receive message
            all_ws[0].send_text.assert_called_once_with(message)
            all_ws[1].send_text.assert_not_called()
            all_ws[2].send_text.assert_called_once_with(message)
            all_ws[3].send_text.assert_not_called()
        
        asyncio.run(run_test())
    
    def test_broadcast_empty_exclude_list(self, manager, multiple_mock_websockets):
        """Test broadcasting with empty exclude list."""
        async def run_test():
            computer_ids = [1, 2, 3]
            message = "Broadcast message"
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message, exclude=[])
            
            # All should receive the message
            for ws in multiple_mock_websockets:
                ws.send_text.assert_called_once_with(message)
        
        asyncio.run(run_test())


class TestConcurrency:
    """Tests for concurrent operations and thread safety."""
    
    def test_concurrent_connects(self, manager):
        """Test multiple concurrent connect operations."""
        async def run_test():
            websockets = []
            for _ in range(10):
                ws = Mock(spec=WebSocket)
                ws.accept = AsyncMock()
                ws.send_text = AsyncMock()
                websockets.append(ws)
            
            # Connect all computers concurrently
            tasks = [
                manager.connect(i, ws)
                for i, ws in enumerate(websockets, start=1)
            ]
            await asyncio.gather(*tasks)
            
            assert manager.get_connection_count() == 10
            for i in range(1, 11):
                assert manager.is_connected(i)
        
        asyncio.run(run_test())
    
    def test_concurrent_disconnects(self, manager, multiple_mock_websockets):
        """Test multiple concurrent disconnect operations."""
        async def run_test():
            computer_ids = [1, 2, 3]
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            # Disconnect all concurrently
            tasks = [manager.disconnect(computer_id) for computer_id in computer_ids]
            await asyncio.gather(*tasks)
            
            assert manager.get_connection_count() == 0
        
        asyncio.run(run_test())
    
    def test_concurrent_mixed_operations(self, manager):
        """Test mixed concurrent operations (connect/disconnect/query)."""
        async def run_test():
            websockets = []
            for _ in range(5):
                ws = Mock(spec=WebSocket)
                ws.accept = AsyncMock()
                ws.send_text = AsyncMock()
                websockets.append(ws)
            
            async def connect_disconnect_cycle(computer_id, ws):
                await manager.connect(computer_id, ws)
                await asyncio.sleep(0.01)  # Small delay
                await manager.disconnect(computer_id)
            
            tasks = [
                connect_disconnect_cycle(i, ws)
                for i, ws in enumerate(websockets, start=1)
            ]
            await asyncio.gather(*tasks)
            
            # All should be disconnected at the end
            assert manager.get_connection_count() == 0
        
        asyncio.run(run_test())


class TestEdgeCases:
    """Tests for edge cases and unusual scenarios."""
    
    def test_connect_with_zero_id(self, manager, mock_websocket):
        """Test connecting with computer ID 0."""
        async def run_test():
            computer_id = 0
            
            await manager.connect(computer_id, mock_websocket)
            
            assert manager.is_connected(computer_id)
            assert manager.get_connection_count() == 1
        
        asyncio.run(run_test())
    
    def test_connect_with_negative_id(self, manager, mock_websocket):
        """Test connecting with negative computer ID."""
        async def run_test():
            computer_id = -1
            
            await manager.connect(computer_id, mock_websocket)
            
            assert manager.is_connected(computer_id)
            assert manager.get_connection_count() == 1
        
        asyncio.run(run_test())
    
    def test_send_empty_message(self, manager, mock_websocket):
        """Test sending an empty message."""
        async def run_test():
            computer_id = 1
            message = ""
            
            await manager.connect(computer_id, mock_websocket)
            await manager.send_to_computer(computer_id, message)
            
            mock_websocket.send_text.assert_called_once_with(message)
        
        asyncio.run(run_test())
    
    def test_broadcast_empty_message(self, manager, multiple_mock_websockets):
        """Test broadcasting an empty message."""
        async def run_test():
            computer_ids = [1, 2, 3]
            message = ""
            
            for computer_id, ws in zip(computer_ids, multiple_mock_websockets):
                await manager.connect(computer_id, ws)
            
            await manager.broadcast(message)
            
            for ws in multiple_mock_websockets:
                ws.send_text.assert_called_once_with(message)
        
        asyncio.run(run_test())
    
    def test_multiple_disconnects_same_computer(self, manager, mock_websocket):
        """Test disconnecting the same computer multiple times."""
        async def run_test():
            computer_id = 1
            
            await manager.connect(computer_id, mock_websocket)
            await manager.disconnect(computer_id)
            await manager.disconnect(computer_id)  # Second disconnect
            await manager.disconnect(computer_id)  # Third disconnect
            
            assert not manager.is_connected(computer_id)
            assert manager.get_connection_count() == 0
        
        asyncio.run(run_test())
    
    def test_get_connection_returns_correct_websocket(self, manager):
        """Test that get_connection returns the correct websocket for each ID."""
        async def run_test():
            ws1 = Mock(spec=WebSocket)
            ws1.accept = AsyncMock()
            ws2 = Mock(spec=WebSocket)
            ws2.accept = AsyncMock()
            ws3 = Mock(spec=WebSocket)
            ws3.accept = AsyncMock()
            
            await manager.connect(1, ws1)
            await manager.connect(2, ws2)
            await manager.connect(3, ws3)
            
            assert manager.get_connection(1) == ws1
            assert manager.get_connection(2) == ws2
            assert manager.get_connection(3) == ws3
        
        asyncio.run(run_test())

