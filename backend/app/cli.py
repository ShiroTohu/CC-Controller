"""Local-only administrative bootstrap and recovery commands."""

import argparse
import getpass
from sqlmodel import Session, select

from app.core.database import create_db_and_tables, get_engine
from app.core.security import audit, passwords, policy
from app.models.auth import Organisation, User, World
from app.models.auth import BrowserSession, OneTimeToken
from sqlalchemy import delete
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.turtle_logs import TurtleLog  # noqa: F401


def bootstrap(session: Session, username: str, password: str, org_name: str):
    if session.exec(select(User)).first():
        raise ValueError("Bootstrap is disabled after the first account is created")
    if len(password) < 12 or len(password) > 256:
        raise ValueError("Password must contain 12–256 characters")
    import re

    if not re.fullmatch(r"[a-z0-9_.-]{3,64}", username):
        raise ValueError(
            "Use 3–64 lowercase letters, digits, dot, underscore or hyphen"
        )
    org = Organisation(name=org_name)
    session.add(org)
    session.flush()
    user = User(
        org_id=org.id,
        username=username,
        password_hash=passwords.hash(password),
        role="owner",
        is_server_admin=True,
    )
    world = World(org_id=org.id, name="Default world")
    session.add(user)
    session.add(world)
    session.flush()
    for model in (Computer, Block):
        for row in session.exec(select(model).where(model.org_id == None)).all():  # noqa: E711
            row.org_id, row.owner_id, row.world_id = org.id, user.id, world.id
            session.add(row)
    session.commit()
    audit(session, "bootstrap", user)
    return user


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    setup = sub.add_parser("bootstrap")
    setup.add_argument("--username", required=True)
    setup.add_argument("--organisation", default="My organisation")
    sub.add_parser("enable-password-login")
    reset = sub.add_parser("reset-password")
    reset.add_argument("--username", required=True)
    args = parser.parse_args()
    create_db_and_tables()
    with Session(get_engine()) as session:
        if args.command == "bootstrap":
            first = getpass.getpass("Administrator password (12+ characters): ")
            if first != getpass.getpass("Confirm password: "):
                raise SystemExit("Passwords do not match")
            bootstrap(session, args.username.lower(), first, args.organisation)
            print(
                "Administrator created; legacy data adopted. Log in and enroll each turtle."
            )
        elif args.command == "enable-password-login":
            row = policy(session)
            row.login_mode = "password"
            session.add(row)
            session.commit()
            audit(session, "offline_enable_password_login")
            print("Password login enabled. Existing passwords are unchanged.")
        else:
            user = session.exec(
                select(User).where(User.username == args.username.lower())
            ).first()
            if user is None:
                raise SystemExit("User not found")
            password = getpass.getpass("New password (12+ characters): ")
            if not 12 <= len(password) <= 256 or password != getpass.getpass(
                "Confirm password: "
            ):
                raise SystemExit("Passwords must match and contain 12–256 characters")
            user.password_hash = passwords.hash(password)
            session.add(user)
            session.exec(
                delete(BrowserSession).where(BrowserSession.user_id == user.id)
            )
            session.exec(
                delete(OneTimeToken).where(
                    (OneTimeToken.issuer_id == user.id)
                    | (
                        (OneTimeToken.kind == "reset")
                        & (OneTimeToken.user_id == user.id)
                    )
                )
            )
            session.commit()
            audit(session, "offline_password_reset", user)
            print("Password reset; browser sessions revoked.")


if __name__ == "__main__":
    main()
