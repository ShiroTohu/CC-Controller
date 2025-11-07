id = os.getComputerID()
url = "ws://localhost:8000/computer/ws?id=" .. id

ws = http.websocket(url)

while true do
    command = ws.receive()
    f = load(command)
    f()
end