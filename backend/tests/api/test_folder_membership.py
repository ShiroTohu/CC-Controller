import pytest
from sqlmodel import select
from app.models.auth import Organisation, User
from app.models.building import BuildJob
from app.models.exploration import PathfindingJob
from app.models.explorer_folder import ExplorerFolderJob, ExplorerFolderMember
from app.models.mining import MineJob, MineJobStatus
from tests.auth_helpers import Computer
from tests.conftest import TEST_HASH
from tests.api.test_explorer_folders import URL, folder_url, login

MOVE = URL.replace('folders?', 'folders/move?')


def seed(session):
    for id in (7,8): session.add(Computer(id=id,type='turtle',x=id,y=63,z=0))
    session.commit()


def test_bulk_move_persists_and_root_restores_without_moving_real_devices(client,session):
    seed(session)
    folder=client.post(URL,json={'name':'Mining'}).json()
    result=client.post(MOVE,json={'computer_ids':[7,8],'folder_id':folder['id']})
    assert result.status_code==200,result.text
    assert result.json()==[{**folder,'computer_ids':[7,8]}]
    assert client.get(URL).json()==result.json()
    assert client.get('/api/v1/computers/7?world_id=1&dimension=minecraft:overworld').json()['x']==7
    renamed=client.patch(folder_url(folder['id']),json={'name':'Workers'})
    assert renamed.json()['computer_ids']==[7,8]
    assert client.delete(folder_url(folder['id'])).status_code==409
    assert client.post(MOVE,json={'computer_ids':[7,8],'folder_id':None}).status_code==200
    assert client.get(URL).json()[0]['computer_ids']==[]
    assert client.delete(folder_url(folder['id'])).status_code==204
    assert session.exec(select(ExplorerFolderMember)).all()==[]


def test_moves_are_atomic_and_view_scoped(client,session):
    seed(session)
    folder=client.post(URL,json={'name':'Mining'}).json()
    assert client.post(MOVE,json={'computer_ids':[7,999],'folder_id':folder['id']}).status_code==404
    assert client.get(URL).json()[0]['computer_ids']==[]
    assert client.post(MOVE.replace('overworld','the_nether'),json={'computer_ids':[7],'folder_id':folder['id']}).status_code==404
    assert client.post(MOVE,json={'computer_ids':[7],'folder_id':999}).status_code==404
    assert session.exec(select(ExplorerFolderMember)).all()==[]


def test_shared_devices_have_independent_private_folder_assignments(client,session):
    seed(session)
    first=client.post(URL,json={'name':'Owner folder'}).json()
    client.post(MOVE,json={'computer_ids':[7],'folder_id':first['id']})
    org=session.get(Organisation,1)
    org.share_turtles=True
    org.share_control=False
    session.add(org)
    session.add(User(id=2,org_id=1,username='member',role='member',password_hash=TEST_HASH))
    session.commit()
    login(client,'member')
    assert client.get(URL).json()==[]
    second=client.post(URL,json={'name':'My folder'}).json()
    assert client.post(MOVE,json={'computer_ids':[7],'folder_id':first['id']}).status_code==404
    response=client.post(MOVE,json={'computer_ids':[7],'folder_id':second['id']})
    assert response.status_code==200,response.text
    assert response.json()[0]['computer_ids']==[7]
    login(client,'admin')
    assert client.get(URL).json()==[{**first,'computer_ids':[7]}]


def test_job_kinds_can_share_ids_and_move_with_devices(client, session):
    seed(session)
    view = dict(owner_id=1, org_id=1, world_id=1, dimension="minecraft:overworld")
    session.add_all([
        MineJob(id=19, **view, computer_id=7, confirmed_by_id=1, home_x=7, home_y=63, home_z=0,
                plan_json="{}", status=MineJobStatus.COMPLETED),
        BuildJob(id=19, **view, computer_id=8, confirmed_by_id=1, plan_json="{}",
                 runtime_json="{}", status="completed"),
        PathfindingJob(id=19, **view, name="Survey"),
        PathfindingJob(id=20, **{**view, "dimension": "minecraft:the_nether"}, name="Nether survey"),
    ])
    session.commit()
    jobs = [{"kind": kind, "id": 19} for kind in ("build", "mining", "pathfinding")]
    folder = client.post(URL, json={"name": "Work site"}).json()
    body = {"computer_ids": [7], "jobs": jobs, "folder_id": folder["id"]}
    unavailable = {**body, "jobs": [*jobs, {"kind": "pathfinding", "id": 20}]}
    assert client.post(MOVE, json=unavailable).status_code == 404
    assert client.get(URL).json() == [folder]
    assert client.post(MOVE, json=body).json() == [{**folder, "computer_ids": [7], "jobs": jobs}]
    renamed = client.patch(folder_url(folder["id"]), json={"name": "New work site"}).json()
    assert renamed["jobs"] == jobs
    assert client.post(MOVE, json={"computer_ids": [7], "folder_id": None}).status_code == 200
    assert client.delete(folder_url(folder["id"])).status_code == 409
    assert client.post(MOVE, json={"jobs": jobs[:1], "folder_id": None}).status_code == 200
    assert client.get(URL).json()[0]["jobs"] == jobs[1:]
    assert session.get(BuildJob, 19).computer_id == 8
    assert session.get(PathfindingJob, 19).name == "Survey"
    assert client.delete(
        "/api/v1/mining/jobs/19?world_id=1&dimension=minecraft:overworld"
    ).status_code == 204
    assert session.exec(select(ExplorerFolderJob.kind)).all() == ["pathfinding"]


def test_shared_job_placement_is_private_and_removed_when_the_job_is_deleted(client, session):
    folder = client.post(URL, json={"name": "Owner folder"}).json()
    job = client.post("/api/v1/exploration/jobs", json={"name": "Survey"}).json()
    jobs = [{"kind": "pathfinding", "id": job["id"]}]
    assert client.post(MOVE, json={"jobs": jobs, "folder_id": folder["id"]}).status_code == 200

    org = session.get(Organisation, 1)
    org.share_turtles = True
    org.share_control = False
    session.add(User(id=2, org_id=1, username="member", role="member", password_hash=TEST_HASH))
    session.commit()
    login(client, "member")
    assert client.get(URL).json() == []
    own = client.post(URL, json={"name": "My folder"}).json()
    assert client.post(MOVE, json={"jobs": jobs, "folder_id": folder["id"]}).status_code == 404
    assert client.post(MOVE, json={"jobs": jobs, "folder_id": own["id"]}).json() == [
        {**own, "jobs": jobs}
    ]
    session.get(Organisation, 1).share_turtles = False
    session.commit()
    assert client.get(URL).json() == [own]
    assert client.post(MOVE, json={"jobs": jobs, "folder_id": None}).status_code == 404

    login(client, "admin")
    assert client.get(URL).json() == [{**folder, "jobs": jobs}]
    assert client.delete(f"/api/v1/exploration/jobs/{job['id']}").status_code == 204
    assert session.exec(select(ExplorerFolderJob)).all() == []
    assert client.delete(folder_url(folder["id"])).status_code == 204


@pytest.mark.parametrize('body',[
    {'computer_ids':[],'folder_id':None}, {'computer_ids':[7,7]},
    {'computer_ids':[True]}, {'computer_ids':list(range(1,252))},
    {'computer_ids':[7],'folder_id':True}, {'computer_ids':[7],'owner_id':2},
    {"jobs": [{"kind": "mining", "id": True}]},
    {"jobs": [{"kind": "build-draft", "id": 1}]},
    {"jobs": [{"kind": "build", "id": 1}] * 2},
    {"computer_ids": list(range(1, 251)), "jobs": [{"kind": "build", "id": 1}]},
])
def test_move_validation(client,body):
    assert client.post(MOVE,json=body).status_code==422


def test_move_requires_csrf(client):
    client.headers['X-CSRF-Token']='wrong'
    assert client.post(MOVE,json={'computer_ids':[7]}).status_code==403


def test_move_requires_login(anonymous_client):
    assert anonymous_client.post(MOVE,json={'computer_ids':[7]}).status_code==401
