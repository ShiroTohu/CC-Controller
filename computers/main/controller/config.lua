-- One configuration file; no per-log files are ever created.
return {
    server_url = "http://localhost:8000",
    heartbeat_interval = 5,
    heartbeat_timeout = 20,
    reconnect_delay = 2,
    log_limit = 120,
    log_message_limit = 256,
    block_queue_limit = 128,
}
