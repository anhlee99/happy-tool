from alembic import context
from sqlalchemy import create_engine

from studio.config import settings

with create_engine(settings.database_url, hide_parameters=True).begin() as connection:
    connection.exec_driver_sql("SELECT pg_advisory_xact_lock(20891501)")
    context.configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()
