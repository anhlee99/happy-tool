-- Các câu lệnh chỉ đọc. Chạy sau khi dùng --commit trên DB demo.
SELECT w.project_id, w.request_key, r.step_key, r.attempt, r.status,
       count(i.ordinal) AS inputs, r.cost_usd
FROM studio.workflow_runs w JOIN studio.agent_runs r ON r.workflow_id=w.id
LEFT JOIN studio.run_inputs i ON i.run_id=r.id
WHERE w.request_key LIKE 'noel-demo-%'
GROUP BY w.id, r.id ORDER BY w.id, r.started_at;

-- Bản nhận xét và bản phân cảnh đọc những bản lời thoại nào?
SELECT a.project_id, a.kind, v.payload, s.version_no AS script_version, s.author_kind
FROM studio.artifacts a JOIN studio.artifact_versions v ON a.id=v.artifact_id
JOIN studio.artifact_versions s ON s.id=v.subject_version_id
JOIN studio.agent_runs r ON r.id=v.producer_run_id
JOIN studio.workflow_runs w ON r.workflow_id=w.id
WHERE w.request_key LIKE 'noel-demo-%' ORDER BY a.project_id,s.version_no;

-- Đối chiếu lời thoại đã duyệt với tài liệu. Một dòng thoại có thể có nhiều nguồn.
SELECT h.project_id, h.approved_no, l->>'id' AS line, l->>'text' AS narration,
       e.statement, e.scope_note, e.source_title,e.uri,e.locator
FROM studio.artifact_heads h JOIN studio.artifact_versions v ON v.id=h.approved_id
CROSS JOIN LATERAL jsonb_array_elements(v.payload->'lines') AS l
LEFT JOIN studio.block_evidence e ON e.version_id=v.id AND e.block_key=l->>'id'
WHERE h.kind='script' AND h.slug='script'
  AND EXISTS (SELECT 1 FROM studio.workflow_runs w
              WHERE w.project_id=h.project_id AND w.request_key LIKE 'noel-demo-%')
ORDER BY h.project_id, line;
