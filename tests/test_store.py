import pytest

from studio import db, service, store


def test_seed_styles_cover_every_kind():
    kinds = {style["kind"] for style in service.list_styles()}
    assert kinds == set(store.KINDS)


def test_saving_same_name_creates_new_version_and_keeps_old():
    first = service.save_style("Thân mật", "voice", "Xưng mình.")
    second = service.save_style("Thân mật", "voice", "Xưng tớ.")
    assert (first["version"], second["version"]) == (1, 2)
    assert first["id"] != second["id"]
    assert service.get_style(first["id"])["body"] == "Xưng mình."
    latest = [s for s in service.list_styles("voice") if s["name"] == "Thân mật"]
    assert [s["id"] for s in latest] == [second["id"]]


def test_archive_hides_style_but_keeps_row():
    style = service.save_style("Tạm", "outline", "Một phần.")
    service.archive_style(style["id"])
    assert all(s["name"] != "Tạm" for s in service.list_styles())
    assert service.get_style(style["id"])["body"] == "Một phần."
    revived = service.save_style("Tạm", "outline", "Hai phần.")
    assert revived["version"] == 2
    assert any(s["id"] == revived["id"] for s in service.list_styles("outline"))


def test_resolve_styles_allows_one_per_kind():
    voices = service.list_styles("voice")
    with db.tx() as con:
        assert store.resolve_styles(con, [voices[0]["id"]]) == {"voice": voices[0]["id"]}
        with pytest.raises(ValueError):
            store.resolve_styles(con, [voices[0]["id"], voices[1]["id"]])
        with pytest.raises(ValueError):
            store.resolve_styles(con, ["khong-ton-tai"])


def test_topic_names_match_ignoring_case_and_spaces():
    with db.tx() as con:
        first = store.topic_get_or_create(con, "Sức  khỏe")
        second = store.topic_get_or_create(con, " sức khỏe ")
        default = store.topic_get_or_create(con, "   ")
    assert first["id"] == second["id"]
    assert default["name"] == "Chung"


def test_invalid_style_input_is_rejected():
    with pytest.raises(service.Invalid):
        service.save_style("Tên", "khong-co", "Nội dung")
    with pytest.raises(service.Invalid):
        service.save_style("  ", "voice", "Nội dung")
    with pytest.raises(service.Invalid):
        service.list_styles("khong-co")


def test_upgrade_old_styles_keeps_archives_and_user_versions():
    original = service.list_styles("format")[0]
    custom = service.save_style(original["name"], "format", "Bản người dùng")
    archived = service.list_styles("voice")[0]
    service.archive_style(archived["id"])
    with db.tx() as con:
        con.execute("ALTER TABLE styles RENAME TO current_styles")
        con.execute(db.STYLE_SCHEMA.replace(",'visual','pacing'", ""))
        con.execute("""INSERT INTO styles SELECT * FROM current_styles
                       WHERE kind NOT IN ('visual','pacing')""")
        con.execute("DROP TABLE current_styles")
    db.init()
    before = service.list_styles()
    db.init()
    assert before == service.list_styles()
    assert custom in before and original not in before
    assert service.get_style(original["id"]) == original
    assert not any(s["name"] == archived["name"] for s in before)
    assert {s["kind"] for s in before} == set(store.KINDS)
