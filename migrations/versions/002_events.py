"""Transactional routing outbox, frozen prompt and output snapshots."""

from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    with op.get_bind().connection.driver_connection.cursor() as cur:
        cur.execute("""
SET LOCAL search_path = studio, pg_catalog;
ALTER TABLE workflow_runs
    ADD COLUMN waiting_for text CHECK (waiting_for IN ('angle','script','source','retry','route')),
    ADD COLUMN generation int NOT NULL DEFAULT 1,
    ADD COLUMN angle_id uuid, ADD COLUMN script_id uuid,
    ADD FOREIGN KEY (project_id, angle_id) REFERENCES artifact_versions(project_id,id),
    ADD FOREIGN KEY (project_id, script_id) REFERENCES artifact_versions(project_id,id);
ALTER TABLE agent_releases ADD COLUMN prompt_text text;
ALTER TABLE agent_runs ADD COLUMN output jsonb,
    ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN enqueue_count int NOT NULL DEFAULT 0;
ALTER TABLE artifacts ADD COLUMN workflow_id uuid, ADD COLUMN generation int,
    ADD FOREIGN KEY (project_id, workflow_id) REFERENCES workflow_runs(project_id,id);
CREATE INDEX workflow_assets ON artifacts(workflow_id,generation);
CREATE TABLE workflow_segments (
    workflow_id uuid NOT NULL, project_id uuid NOT NULL, segment_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal>0),
    FOREIGN KEY (project_id,workflow_id) REFERENCES workflow_runs(project_id,id),
    FOREIGN KEY (project_id,segment_id) REFERENCES source_segments(project_id,id),
    PRIMARY KEY (workflow_id,segment_id), UNIQUE(workflow_id,ordinal)
);
CREATE TABLE workflow_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL,
    workflow_id uuid NOT NULL, agent_run_id uuid,
    seq bigint NOT NULL CHECK (seq>0), event_type text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(payload)='object'),
    dedupe_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    delivery text NOT NULL CHECK(delivery IN ('local','pending','sent','dead')),
    attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(), error text,
    FOREIGN KEY (project_id,workflow_id) REFERENCES workflow_runs(project_id,id),
    FOREIGN KEY (project_id,agent_run_id) REFERENCES agent_runs(project_id,id),
    UNIQUE(workflow_id,seq), UNIQUE(workflow_id,dedupe_key)
);
CREATE INDEX events_pending ON workflow_events(next_at) WHERE delivery='pending';
CREATE FUNCTION protect_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' OR
       (OLD.id,OLD.project_id,OLD.workflow_id,OLD.agent_run_id,OLD.seq,OLD.event_type,
        OLD.payload,OLD.dedupe_key,OLD.created_at) IS DISTINCT FROM
       (NEW.id,NEW.project_id,NEW.workflow_id,NEW.agent_run_id,NEW.seq,NEW.event_type,
        NEW.payload,NEW.dedupe_key,NEW.created_at) THEN
        RAISE EXCEPTION 'Không sửa sự kiện' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER keep_event BEFORE UPDATE OR DELETE ON workflow_events
    FOR EACH ROW EXECUTE FUNCTION protect_event();
CREATE TABLE approvals (
    workflow_id uuid REFERENCES workflow_runs(id), request_key text,
    request jsonb NOT NULL, response jsonb NOT NULL, PRIMARY KEY(workflow_id,request_key)
);
CREATE TRIGGER keep_approval BEFORE UPDATE OR DELETE ON approvals FOR EACH ROW
    EXECUTE FUNCTION reject_rewrite();
SET LOCAL search_path = public, pg_catalog;
""")


def downgrade():
    raise RuntimeError("Không tự động xóa lịch sử điều phối.")
