-- One configuration file; no per-log files are ever created.
return {
    server_url = "http://localhost:8000",
    heartbeat_interval = 5,
    heartbeat_timeout = 20,
    reconnect_delay = 2,
    log_limit = 120,
    log_message_limit = 256,
    block_queue_limit = 128,
    planner = { request_timeout = 15, retries = 3, geo_radius = 16 },
    -- Legacy local-planner settings; server-led exploration no longer uses these caps.
    exploration = {
        radius = 32, depth = 384, height = 16,
        max_cells = 4096, max_steps = 10000, fuel_reserve = 20,
    },
}
