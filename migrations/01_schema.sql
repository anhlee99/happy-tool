-- Content Studio • Migration 001 • PostgreSQL 16
-- Áp dụng một lần trong database đã chọn. Không xóa hoặc ghi đè schema có sẵn.
BEGIN;
CREATE SCHEMA studio;
SET LOCAL search_path = studio, pg_catalog;

-- A. Dự án và ảnh chụp nguồn. Topic thuần túy nằm trong brief, không giả làm bằng chứng.
CREATE TABLE projects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (btrim(title) <> ''),
    brief jsonb NOT NULL CHECK (jsonb_typeof(brief) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects(id),
    kind text NOT NULL CHECK (kind IN ('blog','youtube','paper','note','web','file')),
    title text NOT NULL CHECK (btrim(title) <> ''),
    uri text,
    metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
    captured_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, id)
);

CREATE TABLE source_segments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    source_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    body text NOT NULL CHECK (btrim(body) <> ''),
    locator jsonb NOT NULL CHECK (jsonb_typeof(locator) = 'object' AND locator <> '{}'),
    FOREIGN KEY (project_id, source_id) REFERENCES sources(project_id, id),
    UNIQUE (source_id, ordinal),
    UNIQUE (project_id, id)
);

-- B. Điều phối. Một workflow gồm nhiều bước, một bước có thể thử lại.
CREATE TABLE agent_releases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_key text NOT NULL CHECK (btrim(agent_key) <> ''),
    version integer NOT NULL CHECK (version > 0),
    responsibility text NOT NULL,
    prompt_ref text NOT NULL,
    output_contract text NOT NULL,
    UNIQUE (agent_key, version)
);

CREATE TABLE workflow_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects(id),
    request_key text NOT NULL CHECK (btrim(request_key) <> ''),
    workflow_ref text NOT NULL CHECK (btrim(workflow_ref) <> ''),
    request_data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(request_data) = 'object'),
    brief_snapshot jsonb NOT NULL CHECK (jsonb_typeof(brief_snapshot) = 'object'),
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','waiting_review','succeeded','failed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    CHECK ((status IN ('succeeded','failed','cancelled')) = (finished_at IS NOT NULL)),
    CHECK (finished_at >= created_at),
    UNIQUE (project_id, request_key),
    UNIQUE (project_id, id)
);

CREATE TABLE agent_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    workflow_id uuid NOT NULL,
    release_id uuid NOT NULL REFERENCES agent_releases(id),
    step_key text NOT NULL CHECK (btrim(step_key) <> ''),
    attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
    model_name text NOT NULL,
    config jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(config) = 'object'),
    input_tokens bigint CHECK (input_tokens >= 0),
    output_tokens bigint CHECK (output_tokens >= 0),
    cost_usd numeric(16,8) CHECK (cost_usd >= 0 AND cost_usd <> 'NaN'::numeric),
    error_detail text,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    CHECK ((status IN ('succeeded','failed','cancelled')) = (finished_at IS NOT NULL)),
    CHECK (status NOT IN ('running','succeeded','failed') OR started_at IS NOT NULL),
    CHECK (status <> 'queued' OR started_at IS NULL),
    CHECK (status <> 'failed' OR NULLIF(btrim(error_detail), '') IS NOT NULL),
    CHECK (started_at >= created_at AND finished_at >= COALESCE(started_at, created_at)),
    FOREIGN KEY (project_id, workflow_id) REFERENCES workflow_runs(project_id, id),
    UNIQUE (workflow_id, step_key, attempt),
    UNIQUE (project_id, id)
);
-- Không cho hai attempt đang xử lý hoặc đã thành công cùng chiếm một bước.
CREATE UNIQUE INDEX agent_step_once ON agent_runs(workflow_id, step_key)
    WHERE status IN ('queued','running','succeeded');
CREATE INDEX agent_ready ON agent_runs(created_at, id) WHERE status = 'queued';
CREATE INDEX workflow_history ON workflow_runs(project_id, created_at DESC);
CREATE INDEX runs_by_release ON agent_runs(release_id);

-- Nguồn người dùng nạp trực tiếp không có producer_run_id.
ALTER TABLE sources ADD COLUMN producer_run_id uuid,
    ADD FOREIGN KEY (project_id,producer_run_id) REFERENCES agent_runs(project_id,id);
CREATE INDEX sources_by_run ON sources(producer_run_id) WHERE producer_run_id IS NOT NULL;

-- C. Bằng chứng. Mỗi nhận định có thể dẫn nhiều đoạn, gồm cả đoạn phản biện.
CREATE TABLE claims (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects(id),
    producer_run_id uuid,
    statement text NOT NULL CHECK (btrim(statement) <> ''),
    kind text NOT NULL CHECK (kind IN ('fact','inference','opinion','assumption')),
    scope_note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (project_id, producer_run_id) REFERENCES agent_runs(project_id, id),
    UNIQUE (project_id, id)
);

CREATE TABLE claim_evidence (
    project_id uuid NOT NULL,
    claim_id uuid NOT NULL,
    segment_id uuid NOT NULL,
    stance text NOT NULL CHECK (stance IN ('supports','contradicts','context')),
    note text,
    PRIMARY KEY (claim_id, segment_id),
    FOREIGN KEY (project_id, claim_id) REFERENCES claims(project_id, id),
    FOREIGN KEY (project_id, segment_id) REFERENCES source_segments(project_id, id)
);
CREATE INDEX evidence_reverse ON claim_evidence(segment_id);
CREATE INDEX claims_by_run ON claims(producer_run_id);

-- D. Một sản phẩm logic có nhiều phiên bản. Góc kể, dàn ý, bài và review dùng chung cơ chế.
CREATE TABLE artifacts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects(id),
    kind text NOT NULL CHECK (kind IN ('research','angle','outline','article','script','storyboard','review')),
    slug text NOT NULL CHECK (btrim(slug) <> ''),
    title text NOT NULL,
    approved_version_no integer,
    approved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((approved_version_no IS NULL) = (approved_at IS NULL)),
    UNIQUE (project_id, slug),
    UNIQUE (project_id, id)
);

CREATE TABLE artifact_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    artifact_id uuid NOT NULL,
    version_no integer NOT NULL CHECK (version_no > 0),
    parent_no integer,
    -- Tách bản cha trong lịch sử sửa khỏi bản kịch bản mà storyboard hoặc review đề cập.
    subject_version_id uuid,
    author_kind text NOT NULL CHECK (author_kind IN ('human','agent')),
    producer_run_id uuid,
    schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND payload <> '{}'),
    change_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((author_kind = 'agent') = (producer_run_id IS NOT NULL)),
    CHECK ((version_no = 1 AND parent_no IS NULL)
        OR (version_no > 1 AND parent_no IS NOT NULL AND parent_no < version_no)),
    FOREIGN KEY (project_id, artifact_id) REFERENCES artifacts(project_id, id),
    FOREIGN KEY (project_id, producer_run_id) REFERENCES agent_runs(project_id, id),
    FOREIGN KEY (project_id, subject_version_id) REFERENCES artifact_versions(project_id, id),
    CHECK (subject_version_id IS DISTINCT FROM id),
    FOREIGN KEY (artifact_id, parent_no) REFERENCES artifact_versions(artifact_id, version_no),
    UNIQUE (artifact_id, version_no),
    UNIQUE (project_id, id),
    UNIQUE (producer_run_id, artifact_id)
);
CREATE INDEX versions_by_subject ON artifact_versions(subject_version_id) WHERE subject_version_id IS NOT NULL;
-- Ràng buộc này đảm bảo phiên bản được duyệt thuộc đúng sản phẩm.
ALTER TABLE artifacts ADD CONSTRAINT approved_belongs_to_artifact
    FOREIGN KEY (id, approved_version_no) REFERENCES artifact_versions(artifact_id, version_no);

CREATE TABLE version_claims (
    project_id uuid NOT NULL,
    version_id uuid NOT NULL,
    block_key text NOT NULL CHECK (btrim(block_key) <> ''),
    claim_id uuid NOT NULL,
    PRIMARY KEY (version_id, block_key, claim_id),
    FOREIGN KEY (project_id, version_id) REFERENCES artifact_versions(project_id, id),
    FOREIGN KEY (project_id, claim_id) REFERENCES claims(project_id, id)
);
CREATE INDEX usage_by_claim ON version_claims(claim_id);

-- E. Một dòng là một đầu vào thực tế của một lần thử. Dùng FK thay vì cặp type/id không có FK.
CREATE TABLE run_inputs (
    project_id uuid NOT NULL,
    run_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    segment_id uuid,
    claim_id uuid,
    version_id uuid,
    PRIMARY KEY (run_id, ordinal),
    CHECK (num_nonnulls(segment_id, claim_id, version_id) = 1),
    FOREIGN KEY (project_id, run_id) REFERENCES agent_runs(project_id, id),
    FOREIGN KEY (project_id, segment_id) REFERENCES source_segments(project_id, id),
    FOREIGN KEY (project_id, claim_id) REFERENCES claims(project_id, id),
    FOREIGN KEY (project_id, version_id) REFERENCES artifact_versions(project_id, id)
);
CREATE INDEX inputs_version ON run_inputs(version_id) WHERE version_id IS NOT NULL;
CREATE INDEX inputs_claim ON run_inputs(claim_id) WHERE claim_id IS NOT NULL;
CREATE INDEX inputs_segment ON run_inputs(segment_id) WHERE segment_id IS NOT NULL;

-- Không sửa nội dung đã lưu. Khi dữ liệu thay đổi, tạo dòng mới.
CREATE FUNCTION reject_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'studio.% chỉ thêm mới. Hãy tạo bản mới.', TG_TABLE_NAME
        USING ERRCODE = '55000';
END;
$$;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['agent_releases','sources','source_segments','claims','claim_evidence',
                             'artifact_versions','version_claims','run_inputs'] LOOP
        EXECUTE format('CREATE TRIGGER keep_history BEFORE UPDATE OR DELETE ON studio.%I
                        FOR EACH ROW EXECUTE FUNCTION studio.reject_rewrite()', t);
    END LOOP;
END;
$$;

-- Chặn bản thảo/nhận định từ attempt chưa thành công. Worker đánh dấu succeeded
-- và ghi đầu ra trong cùng transaction, rollback toàn bộ nếu có bất kỳ lỗi nào.
CREATE FUNCTION check_producer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.producer_run_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM studio.agent_runs r WHERE r.id = NEW.producer_run_id
        AND r.project_id = NEW.project_id AND r.status = 'succeeded'
    ) THEN
        RAISE EXCEPTION 'Attempt tạo đầu ra phải thành công và thuộc cùng dự án' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER source_producer BEFORE INSERT ON sources FOR EACH ROW EXECUTE FUNCTION check_producer();
CREATE TRIGGER version_producer BEFORE INSERT ON artifact_versions FOR EACH ROW EXECUTE FUNCTION check_producer();
CREATE TRIGGER claim_producer BEFORE INSERT ON claims FOR EACH ROW EXECUTE FUNCTION check_producer();
CREATE TRIGGER freeze_attempt BEFORE UPDATE OR DELETE ON agent_runs
    FOR EACH ROW WHEN (OLD.status IN ('succeeded','failed','cancelled')) EXECUTE FUNCTION reject_rewrite();

-- Chốt đầu vào trước khi chạy. Khóa hàng để tuần tự hóa với worker nhận việc.
CREATE FUNCTION check_input() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM studio.agent_runs
        WHERE id=NEW.run_id AND project_id=NEW.project_id AND status='queued' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Chỉ thêm đầu vào khi lần chạy đang ở trạng thái queued' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_input BEFORE INSERT ON run_inputs FOR EACH ROW EXECUTE FUNCTION check_input();

-- Lưu phiên bản đích tường minh để cả bản sửa tay cũng liên kết với đúng lời thoại.
CREATE FUNCTION check_subject() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
    SELECT kind INTO k FROM studio.artifacts WHERE id=NEW.artifact_id;
    IF (k IN ('storyboard','review')) <> (NEW.subject_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Chỉ storyboard và review có subject_version_id và phải cung cấp trường này'
            USING ERRCODE='23514';
    END IF;
    IF NEW.subject_version_id IS NULL THEN RETURN NEW; END IF;
    IF NOT EXISTS (
        SELECT FROM studio.artifact_versions v JOIN studio.artifacts a ON a.id=v.artifact_id
        WHERE v.id=NEW.subject_version_id AND v.project_id=NEW.project_id
          AND v.artifact_id<>NEW.artifact_id AND (k<>'storyboard' OR a.kind='script')
    ) THEN RAISE EXCEPTION 'Phiên bản đích không hợp lệ' USING ERRCODE='23514'; END IF;
    IF NEW.producer_run_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM studio.run_inputs WHERE run_id=NEW.producer_run_id AND version_id=NEW.subject_version_id
    ) THEN RAISE EXCEPTION 'Agent phải thực sự nhận phiên bản đích' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_subject BEFORE INSERT ON artifact_versions FOR EACH ROW EXECUTE FUNCTION check_subject();
CREATE TRIGGER keep_artifact_kind BEFORE UPDATE OF id,project_id,kind ON artifacts FOR EACH ROW
    WHEN ((OLD.id, OLD.project_id, OLD.kind) IS DISTINCT FROM (NEW.id, NEW.project_id, NEW.kind))
    EXECUTE FUNCTION reject_rewrite();

-- Brief hiện tại có thể thay đổi. Brief và cấu hình lúc bắt đầu phải giữ nguyên.
CREATE TRIGGER keep_request BEFORE UPDATE ON workflow_runs FOR EACH ROW
    WHEN ((OLD.id,OLD.project_id,OLD.request_key,OLD.workflow_ref,OLD.request_data,OLD.brief_snapshot,OLD.created_at)
       IS DISTINCT FROM
          (NEW.id,NEW.project_id,NEW.request_key,NEW.workflow_ref,NEW.request_data,NEW.brief_snapshot,NEW.created_at))
    EXECUTE FUNCTION reject_rewrite();
CREATE TRIGGER freeze_workflow BEFORE UPDATE OR DELETE ON workflow_runs FOR EACH ROW
    WHEN (OLD.status IN ('succeeded','failed','cancelled')) EXECUTE FUNCTION reject_rewrite();

-- Một attempt luôn bắt đầu từ queued và chỉ chuyển trạng thái theo chiều tiến.
CREATE FUNCTION check_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status <> 'queued' THEN
            RAISE EXCEPTION 'Tạo attempt ở trạng thái queued' USING ERRCODE='23514';
        END IF;
        PERFORM 1 FROM studio.workflow_runs WHERE id=NEW.workflow_id AND project_id=NEW.project_id
              AND status IN ('queued','running') FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Workflow không thể nhận thêm attempt' USING ERRCODE='23514';
        END IF;
    ELSE
        IF (OLD.id,OLD.project_id,OLD.workflow_id,OLD.release_id,OLD.step_key,OLD.attempt,OLD.model_name,OLD.config,OLD.created_at)
           IS DISTINCT FROM
           (NEW.id,NEW.project_id,NEW.workflow_id,NEW.release_id,NEW.step_key,NEW.attempt,NEW.model_name,NEW.config,NEW.created_at)
           OR (OLD.started_at IS NOT NULL AND OLD.started_at IS DISTINCT FROM NEW.started_at)
           OR (OLD.status='queued' AND NEW.status NOT IN ('queued','running','cancelled'))
           OR (OLD.status='running' AND NEW.status='queued') THEN
            RAISE EXCEPTION 'Cấu hình hoặc chuyển trạng thái attempt không hợp lệ' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_attempt BEFORE INSERT OR UPDATE ON agent_runs FOR EACH ROW EXECUTE FUNCTION check_attempt();

CREATE VIEW artifact_heads AS
SELECT a.project_id, a.id AS artifact_id, a.kind, a.slug, a.title,
       head.version_no AS latest_no, head.id AS latest_id,
       a.approved_version_no AS approved_no, ok.id AS approved_id
FROM artifacts a
LEFT JOIN LATERAL (
    SELECT id, version_no FROM artifact_versions v WHERE v.artifact_id=a.id
    ORDER BY version_no DESC LIMIT 1
) head ON true
LEFT JOIN artifact_versions ok ON ok.artifact_id=a.id AND ok.version_no=a.approved_version_no;

CREATE VIEW block_evidence AS
SELECT v.project_id, v.artifact_id, v.id AS version_id, v.version_no, vc.block_key,
       c.id AS claim_id, c.statement, c.kind AS claim_kind, c.scope_note,
       ce.stance, ce.note, ss.id AS segment_id, ss.body, ss.locator,
       s.id AS source_id, s.title AS source_title, s.uri
FROM version_claims vc JOIN artifact_versions v ON v.id=vc.version_id
JOIN claims c ON c.id=vc.claim_id
LEFT JOIN claim_evidence ce ON ce.claim_id=c.id
LEFT JOIN source_segments ss ON ss.id=ce.segment_id
LEFT JOIN sources s ON s.id=ss.source_id;
COMMIT;
