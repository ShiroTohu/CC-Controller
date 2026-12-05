def test_terminal_center_and_rotated_outer_host(client, session):
    issued = client.post(
        "/api/v1/enrollment-keys",
        json={
            "world_id": 1,
            "gps_role": "center",
            "gps_rotation": 90,
        },
    )
    assert issued.status_code == 200, issued.text
    setup = issued.json()
    scope = {"world_id": 1, "gps_setup_id": setup["gps_setup_id"], "gps_rotation": 90}
    assert (
        client.post(
            "/api/v1/enrollment-keys", json={**scope, "gps_role": "east"}
        ).status_code
        == 409
    )
    body = dict(
        key=setup["key"],
        minecraft_id=301,
        device_type="gps",
        x=100,
        y=70,
        z=100,
        direction="north",
    )
    url = "/api/v1/auth/device/enroll"
    resolved = client.post(url, json={**body, "op": "gps-layout"})
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["center"] is None
    assert client.post(url, json=body).status_code == 200
    assert client.post(url, json={**body, "op": "gps-layout"}).status_code == 400
    outer = client.post("/api/v1/enrollment-keys", json={**scope, "gps_role": "east"})
    assert outer.status_code == 200, outer.text
    body.update(key=outer.json()["key"], minecraft_id=302)
    resolved = client.post(url, json={**body, "op": "gps-layout"})
    assert resolved.json()["position"] == {"x": 100, "y": 70, "z": 108}
    assert client.post(url, json={**body, "x": 108}).status_code == 422
    response = client.post(url, json={**body, "z": 108})
    assert response.status_code == 200, response.text
    from app.models.computers import Computer
    from app.services.telemetry_service import serialize_computer

    host = serialize_computer(
        session, session.get(Computer, response.json()["device_id"])
    )
    assert host["gps_rotation"] == 90
    assert host["gps_setup_id"] == setup["gps_setup_id"]
