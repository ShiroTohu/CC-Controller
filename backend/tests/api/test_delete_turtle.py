from sqlmodel import select
from tests.auth_helpers import Computer, Block
from app.models.computers import Computer as ComputerModel
from app.models.exploration import ExplorationJob, ExplorationVisit
from app.models.blocks import Block as BlockModel
from app.models.auth import OneTimeToken
from app.models.mining import MineAction, MineActionStatus, MineJob, MineJobStatus


def test_delete_turtle_cleans_planning_but_preserves_map(client, session):
    session.add(Computer(id=71, type='turtle', x=5, y=63, z=8))
    session.add(Computer(id=72, type='turtle', x=6, y=63, z=8))
    session.add(Block(x=5, y=62, z=8, name='minecraft:stone'))
    session.commit()
    scope = dict(org_id=1, owner_id=1, world_id=1, dimension='minecraft:overworld')
    session.add(ExplorationJob(computer_id=71, home_x=5,home_y=63,home_z=8, **scope))
    session.add(ExplorationVisit(computer_id=71, x=5,y=63,z=8, **scope))
    session.commit()
    issued = client.post('/api/v1/enrollment-keys',json={'computer_id':71})
    assert issued.status_code == 200
    result = client.delete('/api/v1/computers/71?world_id=1&dimension=minecraft:overworld')
    assert result.status_code == 204, result.text
    session.expire_all()
    assert session.get(ComputerModel,71) is None
    assert session.get(ComputerModel,72) is not None
    assert session.get(ExplorationJob,71) is None
    assert not session.exec(select(ExplorationVisit).where(ExplorationVisit.computer_id==71)).all()
    assert not session.exec(select(OneTimeToken).where(OneTimeToken.computer_id==71)).all()
    assert len(session.exec(select(BlockModel)).all()) == 1
    assert client.delete('/api/v1/computers/71?world_id=1').status_code == 404


def test_delete_cannot_cross_world_scope(client, session):
    session.add(Computer(id=71,type='turtle',x=5,y=63,z=8))
    session.commit()
    assert client.delete('/api/v1/computers/71?world_id=1&dimension=minecraft:the_nether').status_code == 404
    session.expire_all()
    assert session.get(ComputerModel,71) is not None


def test_delete_gps_removes_only_that_host_and_its_layout(client, session):
    from app.models.gps_host import GPSHost
    session.add(Computer(id=71,type='gps',x=5,y=63,z=8))
    session.add(Computer(id=72,type='gps',x=13,y=63,z=8))
    session.add(Block(x=5,y=62,z=8,name='minecraft:stone'))
    session.commit()
    session.add(GPSHost(computer_id=71,center_x=5,center_y=63,center_z=8,role='center'))
    session.add(GPSHost(computer_id=72,center_x=5,center_y=63,center_z=8,role='east'))
    session.commit()
    result=client.delete('/api/v1/computers/71?world_id=1&dimension=minecraft:overworld')
    assert result.status_code==204,result.text
    session.expire_all()
    assert session.get(ComputerModel,71) is None
    assert session.get(GPSHost,71) is None
    assert session.get(ComputerModel,72) is not None
    assert session.get(GPSHost,72) is not None
    assert len(session.exec(select(BlockModel)).all())==1


def test_delete_turtle_waits_for_mine_and_cleans_finished_records(client, session):
    session.add(Computer(id=71, type="turtle", x=5, y=63, z=8))
    session.commit()
    job = MineJob(
        computer_id=71,
        owner_id=1,
        confirmed_by_id=1,
        org_id=1,
        world_id=1,
        dimension="minecraft:overworld",
        home_x=5,
        home_y=63,
        home_z=8,
        plan_json="{}",
        status=MineJobStatus.CANCELLING,
    )
    session.add(job)
    session.flush()
    job_id = job.id
    session.add(
        MineAction(
            job_id=job_id, sequence=1, request_json="{}", status=MineActionStatus.UNCERTAIN
        )
    )
    session.commit()

    url = "/api/v1/computers/71?world_id=1&dimension=minecraft:overworld"
    rejected = client.delete(url)
    assert rejected.status_code == 409 and "reserved for Mine" in rejected.text
    session.expire_all()
    assert session.get(ComputerModel, 71) is not None
    job = session.get(MineJob, job_id)
    assert job.status == MineJobStatus.CANCELLING
    action = session.get(MineAction, (job_id, 1))
    assert action.status == MineActionStatus.UNCERTAIN

    job.status = MineJobStatus.CANCELLED
    action.status = MineActionStatus.FAILED
    session.commit()

    removed = client.delete(url)
    assert removed.status_code == 204, removed.text
    session.expire_all()
    assert session.get(ComputerModel, 71) is None
    assert session.get(MineJob, job_id) is None
    assert session.get(MineAction, (job_id, 1)) is None
