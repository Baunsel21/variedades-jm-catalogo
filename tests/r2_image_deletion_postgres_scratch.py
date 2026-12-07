#!/usr/bin/env python3
"""PostgreSQL 17 scratch regression for Sandbox R2 image deletion serialization.

Creates disposable databases on a local socket by default, or on an explicitly
configured scratch TCP endpoint for isolated CI. No Supabase, Cloudflare, or R2
calls occur; the socket mode requires passwordless sudo as the postgres OS user.
"""
from __future__ import annotations

import json
import os
import select
import shlex
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests/fixtures/r2_image_deletion_scratch_setup.sql"
MIGRATION = ROOT / "supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261207033159_sandbox_r2_image_deletion_serialization.sql"
ADMIN = "11111111-1111-1111-1111-111111111111"
NON_ADMIN = "22222222-2222-2222-2222-222222222222"
SUPERVISOR = ["sudo", "-n", "-u", "postgres"]
SCRATCH_HOST = os.getenv("SCRATCH_PGHOST", "").strip()
SCRATCH_PORT = os.getenv("SCRATCH_PGPORT", "5432")
SCRATCH_USER = os.getenv("SCRATCH_PGUSER", "postgres")
DATABASES: list[str] = []
CREATED_ROLES: list[str] = []


def command(args: list[str], *, input_text: str | None = None, timeout: int = 60,
            expect: int | None = 0, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(args, input=input_text, text=True, capture_output=True, timeout=timeout, env=env)
    if expect is not None and proc.returncode != expect:
        raise AssertionError(
            f"command returned {proc.returncode}, expected {expect}: {shlex.join(args)}\n"
            f"stdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"
        )
    return proc


def pg_environment() -> dict[str, str] | None:
    if not SCRATCH_HOST:
        return None
    env = os.environ.copy()
    if "SCRATCH_PGPASSWORD" in env:
        env["PGPASSWORD"] = env["SCRATCH_PGPASSWORD"]
    return env


def psql_args(args: list[str], *, unbuffered: bool = False) -> list[str]:
    if SCRATCH_HOST:
        prefix = (["stdbuf", "-oL"] if unbuffered else []) + [
            "psql", "-h", SCRATCH_HOST, "-p", SCRATCH_PORT, "-U", SCRATCH_USER
        ]
    else:
        prefix = SUPERVISOR + (["stdbuf", "-oL"] if unbuffered else []) + ["psql"]
    return prefix + args


def pg_tool_args(tool: str, args: list[str]) -> list[str]:
    if SCRATCH_HOST:
        return [tool, "-h", SCRATCH_HOST, "-p", SCRATCH_PORT, "-U", SCRATCH_USER] + args
    return SUPERVISOR + [tool] + args


def psql(db: str, sql: str, *, expect: int | None = 0, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return command(
        psql_args(["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql]),
        timeout=timeout,
        expect=expect,
        env=pg_environment(),
    )


def psql_file(db: str, file: Path, *, expect: int | None = 0) -> subprocess.CompletedProcess[str]:
    return command(
        psql_args(["-X", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", str(file)]),
        timeout=120,
        expect=expect,
        env=pg_environment(),
    )


def create_db(label: str) -> str:
    name = f"sirevya_r2_{uuid.uuid4().hex[:10]}_{label}"
    command(pg_tool_args("createdb", [name]), env=pg_environment())
    DATABASES.append(name)
    return name


def apply_fixture(db: str) -> None:
    psql_file(db, FIXTURE)


def apply_migration_twice(db: str) -> None:
    psql_file(db, MIGRATION)
    psql_file(db, MIGRATION)


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def claim(db: str, key: str, token: str | None = None, *, user: str = ADMIN) -> dict:
    token = token or str(uuid.uuid4())
    sql = (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(user)},false); "
        f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(key)},{sql_literal(token)}::uuid);"
    )
    output = psql(db, sql).stdout.strip().splitlines()
    return json.loads(output[-1])


def begin_upload(db: str, key: str, token: str | None = None) -> dict:
    token = token or str(uuid.uuid4())
    sql = (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
        f"SELECT public.sirevya_begin_r2_product_image_upload({sql_literal(key)},{sql_literal(token)}::uuid,"
        f"'{'a' * 64}');"
    )
    output = psql(db, sql).stdout.strip().splitlines()
    return json.loads(output[-1])


def finish_upload(db: str, key: str, token: str, available: bool = True) -> dict:
    sql = (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
        f"SELECT public.sirevya_finish_r2_product_image_upload({sql_literal(key)},"
        f"{sql_literal(token)}::uuid,{str(available).lower()},{sql_literal('a' * 64)});"
    )
    output = psql(db, sql).stdout.strip().splitlines()
    return json.loads(output[-1])


def finish_delete(db: str, key: str, token: str, deleted: bool) -> dict:
    sql = (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
        f"SELECT public.sirevya_finish_r2_product_image_deletion({sql_literal(key)},"
        f"{sql_literal(token)}::uuid,{str(deleted).lower()});"
    )
    output = psql(db, sql).stdout.strip().splitlines()
    return json.loads(output[-1])


def assert_true(value: bool, message: str) -> None:
    if not value:
        raise AssertionError(message)


def start_held_transaction(db: str, sql_before_marker: str, marker: str, hold_seconds: float = 1.8):
    args = psql_args(["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-d", db], unbuffered=True)
    proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, bufsize=1, env=pg_environment())
    assert proc.stdin is not None and proc.stdout is not None
    script = (
        sql_before_marker.rstrip()
        + f"\n\\echo {marker}\nSELECT pg_sleep({hold_seconds});\nCOMMIT;\n"
    )
    proc.stdin.write(script)
    proc.stdin.close()
    lines: list[str] = []
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        ready, _, _ = select.select([proc.stdout], [], [], 0.2)
        if not ready:
            if proc.poll() is not None:
                break
            continue
        line = proc.stdout.readline()
        if not line:
            break
        lines.append(line.rstrip("\n"))
        if line.strip() == marker:
            return proc, lines
    try:
        proc.kill()
    except ProcessLookupError:
        pass
    stdout_rest = proc.stdout.read() if proc.stdout else ""
    stderr_text = proc.stderr.read() if proc.stderr else ""
    raise AssertionError(f"psql did not reach {marker}; output={lines + [stdout_rest]}; stderr={stderr_text}")


def finish_held_process(proc: subprocess.Popen[str], already_read: list[str]) -> tuple[int, str, str]:
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()
        raise AssertionError("held PostgreSQL test transaction did not finish")
    remaining = proc.stdout.read() if proc.stdout else ""
    stderr = proc.stderr.read() if proc.stderr else ""
    return proc.returncode or 0, "\n".join(already_read) + "\n" + remaining, stderr


def check_privileges(db: str) -> None:
    sql = """
    SELECT
      has_schema_privilege('authenticated','sirevya_private','USAGE')::text || ',' ||
      has_table_privilege('authenticated','sirevya_private.r2_product_image_state','SELECT')::text || ',' ||
      has_function_privilege('anon','public.sirevya_claim_r2_product_image_deletion(text,uuid)','EXECUTE')::text || ',' ||
      has_function_privilege('service_role','public.sirevya_claim_r2_product_image_deletion(text,uuid)','EXECUTE')::text || ',' ||
      has_function_privilege('authenticated','public.sirevya_claim_r2_product_image_deletion(text,uuid)','EXECUTE')::text
    """
    values = psql(db, sql).stdout.strip().splitlines()[-1].split(",")
    assert_true(values == ["false", "false", "false", "false", "true"], f"unexpected ACLs: {values}")


def check_reference_scan(db: str) -> None:
    owner = "owner_ref"
    key = f"products/{owner}/gallery/{'a' * 32}.webp"
    url = f"https://sirevya-images-sandbox.variedadesjm99.workers.dev/{key}"
    cases = [
        ("main image", f"INSERT INTO public.products(id,image_url) VALUES('ref-main',{sql_literal(url)});", "DELETE FROM public.products WHERE id='ref-main';"),
        ("variant and guide", f"INSERT INTO public.products(id,variants,size_guide_image) VALUES('ref-variant',jsonb_build_array(jsonb_build_object('image',{sql_literal(url)})),{sql_literal(url)});", "DELETE FROM public.products WHERE id='ref-variant';"),
        ("gallery", f"INSERT INTO public.product_images(id,image_path) VALUES('ref-gallery',{sql_literal(url)});", "DELETE FROM public.product_images WHERE id='ref-gallery';"),
        ("Wompi/COD order snapshot", f"INSERT INTO public.orders(id,payment_method,items) VALUES('ref-order','COD',jsonb_build_array(jsonb_build_object('image_url',{sql_literal(url)})));", "DELETE FROM public.orders WHERE id='ref-order';"),
        ("web order snapshot", f"INSERT INTO public.web_orders(id,items) VALUES('ref-web-order',jsonb_build_array(jsonb_build_object('image_url',{sql_literal(url)})));", "DELETE FROM public.web_orders WHERE id='ref-web-order';"),
        ("admin archive/history metadata", f"INSERT INTO public.admin_history_actions(id,metadata) VALUES(1,jsonb_build_object('snapshot',{sql_literal(url)}));", "DELETE FROM public.admin_history_actions WHERE id=1;"),
        ("homepage/banner config", f"INSERT INTO public.store_settings(id,homepage_config) VALUES(1,jsonb_build_object('hero_image',{sql_literal(url)}));", "DELETE FROM public.store_settings WHERE id=1;"),
        ("promotion/button URL", f"INSERT INTO public.storefront_promotion_settings(id,button_url) VALUES(1,{sql_literal(url)});", "DELETE FROM public.storefront_promotion_settings WHERE id=1;"),
        ("tracking URL", f"INSERT INTO public.web_order_tracking(id,tracking_url) VALUES('ref-tracking',{sql_literal(url)});", "DELETE FROM public.web_order_tracking WHERE id='ref-tracking';"),
        ("sales archive row", f"INSERT INTO public.sales(id,product_name,archived_at) VALUES(1,{sql_literal(url)},now());", "DELETE FROM public.sales WHERE id=1;"),
        ("Telegram outbox payload", f"INSERT INTO public.sirevya_telegram_outbox(id,payload) VALUES(1,jsonb_build_object('image',{sql_literal(url)}));", "DELETE FROM public.sirevya_telegram_outbox WHERE id=1;"),
    ]
    for index, (label, insert_sql, delete_sql) in enumerate(cases, 1):
        psql(db, insert_sql)
        result = claim(db, key)
        assert_true(result.get("claimed") is False and result.get("reason") == "referenced",
                    f"reference not found for {label}: {result}")
        psql(db, delete_sql)
        print(f"  reference scan: PASS — {label}")


def check_write_guards(db: str) -> None:
    key = f"products/guard-owner/gallery/{'b' * 32}.webp"
    token = str(uuid.uuid4())
    claimed = claim(db, key, token)
    assert_true(claimed.get("claimed") is True, f"expected deletion claim before guard tests: {claimed}")
    url = f"https://sirevya-images-sandbox.variedadesjm99.workers.dev/{key}"
    inserts = [
        ("products", f"INSERT INTO public.products(id,image_url) VALUES('guard-product',{sql_literal(url)});"),
        ("product_images", f"INSERT INTO public.product_images(id,image_path) VALUES('guard-gallery',{sql_literal(url)});"),
        ("orders", f"INSERT INTO public.orders(id,items) VALUES('guard-order',jsonb_build_array(jsonb_build_object('image',{sql_literal(url)})));"),
        ("web_orders", f"INSERT INTO public.web_orders(id,items) VALUES('guard-web-order',jsonb_build_array(jsonb_build_object('image',{sql_literal(url)})));"),
        ("admin_history_actions", f"INSERT INTO public.admin_history_actions(id,metadata) VALUES(2,jsonb_build_object('image',{sql_literal(url)}));"),
        ("store_settings", f"INSERT INTO public.store_settings(id,homepage_config) VALUES(2,jsonb_build_object('image',{sql_literal(url)}));"),
        ("storefront_promotion_settings", f"INSERT INTO public.storefront_promotion_settings(id,button_url) VALUES(2,{sql_literal(url)});"),
        ("web_order_tracking", f"INSERT INTO public.web_order_tracking(id,tracking_url) VALUES('guard-tracking',{sql_literal(url)});"),
        ("sales", f"INSERT INTO public.sales(id,product_name) VALUES(2,{sql_literal(url)});"),
        ("sirevya_telegram_outbox", f"INSERT INTO public.sirevya_telegram_outbox(id,payload) VALUES(2,jsonb_build_object('image',{sql_literal(url)}));"),
    ]
    for label, insert_sql in inserts:
        result = psql(db, insert_sql, expect=None)
        assert_true(result.returncode != 0 and "R2 image key is not referenceable" in result.stderr,
                    f"reference insert was not blocked on {label}: rc={result.returncode}; {result.stderr}")
        print(f"  reference creation guard: PASS — {label}")
    completed = finish_delete(db, key, token, True)
    assert_true(completed.get("completed") is True, f"delete completion failed: {completed}")
    blocked_upload = begin_upload(db, key)
    assert_true(blocked_upload.get("claimed") is False and blocked_upload.get("reason") == "tombstoned",
                f"deleted key was reusable: {blocked_upload}")


def check_upload_claim_lease(db: str) -> None:
    key = f"products/lease-owner/gallery/{'l' * 32}.webp"
    old_token, new_token = str(uuid.uuid4()), str(uuid.uuid4())
    first = begin_upload(db, key, old_token)
    assert_true(first.get("claimed") is True, f"initial upload claim failed: {first}")
    current = psql(db, f"SELECT state || ',' || operation_token::text || ',' || (lease_until > clock_timestamp())::text FROM sirevya_private.r2_product_image_state WHERE object_key={sql_literal(key)};").stdout.strip()
    assert_true(current == f"uploading,{old_token},true", f"upload claim did not create finite active lease: {current}")

    active = begin_upload(db, key, str(uuid.uuid4()))
    assert_true(active.get("claimed") is False and active.get("reason") == "upload_in_progress",
                f"active upload lease was reclaimed early: {active}")

    psql(db, f"UPDATE sirevya_private.r2_product_image_state SET lease_until=clock_timestamp()-interval '1 second' WHERE object_key={sql_literal(key)};")
    delete_during_upload = claim(db, key)
    assert_true(delete_during_upload.get("claimed") is False and delete_during_upload.get("reason") == "upload_in_progress",
                f"delete claim was allowed for stale/ambiguous upload: {delete_during_upload}")

    reclaimed = begin_upload(db, key, new_token)
    assert_true(reclaimed.get("claimed") is True, f"expired upload lease was not reclaimable: {reclaimed}")
    stale = finish_upload(db, key, old_token)
    assert_true(stale.get("completed") is False, f"stale operation token finalized reclaimed upload: {stale}")
    still_current = psql(db, f"SELECT operation_token::text || ',' || (lease_until > clock_timestamp())::text FROM sirevya_private.r2_product_image_state WHERE object_key={sql_literal(key)};").stdout.strip()
    assert_true(still_current == f"{new_token},true", f"stale finalization changed current claim: {still_current}")
    finished = finish_upload(db, key, new_token)
    assert_true(finished.get("completed") is True, f"current upload token could not finalize: {finished}")
    final_state = psql(db, f"SELECT state || ',' || (operation_token IS NULL)::text || ',' || (lease_until IS NULL)::text FROM sirevya_private.r2_product_image_state WHERE object_key={sql_literal(key)};").stdout.strip()
    assert_true(final_state == "available,true,true", f"successful upload did not clear lease/token: {final_state}")
    print("PASS — upload lease active/reclaim, stale-token finalization and fail-closed deletion")

    failed_key = f"products/lease-owner/gallery/{'m' * 32}.webp"
    failed_token, retry_token = str(uuid.uuid4()), str(uuid.uuid4())
    assert_true(begin_upload(db, failed_key, failed_token).get("claimed") is True, "initial ambiguous upload claim failed")
    assert_true(finish_upload(db, failed_key, failed_token, False).get("completed") is True, "failed upload state did not finalize")
    blocked = claim(db, failed_key)
    assert_true(blocked.get("claimed") is False and blocked.get("verification_complete") is False and
                blocked.get("reason") == "upload_outcome_unknown", f"unconfirmed upload was deletable: {blocked}")
    assert_true(begin_upload(db, failed_key, retry_token).get("claimed") is True, "failed upload could not be reconciled by retry")
    assert_true(finish_upload(db, failed_key, retry_token, True).get("completed") is True, "confirmed upload retry did not finalize")
    delete_token = str(uuid.uuid4())
    reclaimed_delete = claim(db, failed_key, delete_token)
    assert_true(reclaimed_delete.get("claimed") is True, f"confirmed retry did not restore legitimate delete path: {reclaimed_delete}")
    assert_true(finish_delete(db, failed_key, delete_token, True).get("completed") is True,
                "legitimate delete could not finalize after upload reconciliation")
    print("PASS — upload_failed blocks deletion until an authenticated retry confirms the key")


def check_concurrent_claims(db: str) -> None:
    key = f"products/race-owner/gallery/{'c' * 32}.webp"
    token_a, token_b = str(uuid.uuid4()), str(uuid.uuid4())
    a_sql = (
        "BEGIN;\n"
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false);\n"
        f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(key)},{sql_literal(token_a)}::uuid);"
    )
    proc_a, lines_a = start_held_transaction(db, a_sql, "CLAIM_A_READY")
    result_b = psql(db, (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
        f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(key)},{sql_literal(token_b)}::uuid);"
    ), timeout=15)
    rc_a, out_a, err_a = finish_held_process(proc_a, lines_a)
    assert_true(rc_a == 0, f"first claim process failed: {err_a}; {out_a}")
    data_a = next((json.loads(line) for line in lines_a if line.startswith('{')), None)
    data_b = json.loads(result_b.stdout.strip().splitlines()[-1])
    assert_true(data_a and data_a.get("claimed") is True, f"first concurrent claim did not win: {lines_a}")
    assert_true(data_b.get("claimed") is False and data_b.get("reason") == "delete_in_progress",
                f"second concurrent claim was not rejected as busy: {data_b}")
    assert_true(f'"claimed": true' in out_a or data_a.get("claimed") is True, "claim A output missing")
    print("  independent connections: PASS — exactly one concurrent delete claim, second sees delete_in_progress")


def check_delete_first_reference_race(db: str) -> None:
    key = f"products/race-owner/gallery/{'d' * 32}.webp"
    token = str(uuid.uuid4())
    a_sql = (
        "BEGIN;\n"
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false);\n"
        f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(key)},{sql_literal(token)}::uuid);"
    )
    proc_a, lines_a = start_held_transaction(db, a_sql, "DELETE_CLAIM_READY")
    url = f"https://sirevya-images-sandbox.variedadesjm99.workers.dev/{key}"
    insert = f"INSERT INTO public.products(id,image_url) VALUES('race-after-delete',{sql_literal(url)});"
    writer = psql(db, insert, expect=None, timeout=15)
    rc_a, out_a, err_a = finish_held_process(proc_a, lines_a)
    assert_true(rc_a == 0, f"delete claim transaction failed: {err_a}; {out_a}")
    assert_true(writer.returncode != 0 and "R2 image key is not referenceable" in writer.stderr,
                f"writer created a post-claim reference instead of failing closed: rc={writer.returncode}; {writer.stderr}")
    rows = psql(db, "SELECT count(*) FROM public.products WHERE id='race-after-delete';").stdout.strip()
    assert_true(rows == "0", f"reference row exists after delete claim: {rows}")
    print("  independent connections: PASS — delete claim wins; simultaneous reference writer blocks then is rejected")
    done = finish_delete(db, key, token, True)
    assert_true(done.get("completed") is True, f"finalizing race test tombstone failed: {done}")


def check_reference_first_delete_race(db: str) -> None:
    key = f"products/race-owner/gallery/{'e' * 32}.webp"
    url = f"https://sirevya-images-sandbox.variedadesjm99.workers.dev/{key}"
    insert_sql = (
        "BEGIN;\n"
        f"INSERT INTO public.products(id,image_url) VALUES('race-before-delete',{sql_literal(url)});"
    )
    proc_writer, writer_lines = start_held_transaction(db, insert_sql, "REFERENCE_WRITER_READY")
    token = str(uuid.uuid4())
    claim_result = psql(db, (
        f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
        f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(key)},{sql_literal(token)}::uuid);"
    ), timeout=15)
    rc_writer, out_writer, err_writer = finish_held_process(proc_writer, writer_lines)
    assert_true(rc_writer == 0, f"reference-writer transaction failed: {err_writer}; {out_writer}")
    data = json.loads(claim_result.stdout.strip().splitlines()[-1])
    assert_true(data.get("claimed") is False and data.get("reason") == "referenced",
                f"delete claim ignored committed concurrent reference: {data}")
    psql(db, "DELETE FROM public.products WHERE id='race-before-delete';")
    print("  independent connections: PASS — reference writer wins; later delete claim sees referenced")


def cleanup() -> None:
    for db in reversed(DATABASES):
        subprocess.run(pg_tool_args("dropdb", ["--if-exists", db]), check=False, capture_output=True, text=True, env=pg_environment())
    for role in CREATED_ROLES:
        subprocess.run(psql_args(["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", "postgres", "-c", f'DROP ROLE IF EXISTS "{role}"']), check=False, capture_output=True, text=True, env=pg_environment())


def main() -> int:
    client_version = command(["psql", "--version"]).stdout.strip()
    server_version_num = psql("postgres", "SHOW server_version_num;").stdout.strip()
    assert_true(server_version_num.startswith("17"),
                f"this runner requires a PostgreSQL 17 server, got server_version_num {server_version_num}")
    ready_args = ["pg_isready"]
    if SCRATCH_HOST:
        ready_args += ["-h", SCRATCH_HOST, "-p", SCRATCH_PORT, "-U", SCRATCH_USER]
    assert_true(command(ready_args, env=pg_environment()).returncode == 0, "scratch PostgreSQL is not accepting connections")
    existing = set(psql("postgres", "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname;").stdout.splitlines())
    CREATED_ROLES.extend(sorted({"anon", "authenticated", "service_role"} - existing))
    target = "CI service TCP" if SCRATCH_HOST else "local socket"
    print(f"PostgreSQL scratch target: {client_version}; server_version_num={server_version_num}; {target} only")

    main_db = create_db("main")
    apply_fixture(main_db)
    apply_migration_twice(main_db)
    print("PASS — clean fixture plus migration applied twice")

    trigger_count = psql(main_db, "SELECT count(*) FROM pg_catalog.pg_trigger WHERE tgname LIKE 'sirevya_r2_guard_%' AND NOT tgisinternal AND tgenabled IN ('O','A');").stdout.strip()
    assert_true(trigger_count == "10", f"expected 10 enabled reference guards, found {trigger_count}")
    check_privileges(main_db)
    print("PASS — private schema/table denied to API roles; only authenticated can execute claim RPC")

    isolation = psql(main_db, "SHOW transaction_isolation;").stdout.strip()
    assert_true(isolation == "read committed", f"expected READ COMMITTED test isolation, got {isolation}")
    check_reference_scan(main_db)

    normalized = psql(main_db, "SELECT sirevya_private.r2_document_contains_key('https://host/products%2525252fowner%25252fgallery%25252ffile.webp','products/owner/gallery/file.webp')::text;").stdout.strip()
    assert_true(normalized == "true", f"nested-encoded reference was not recognized: {normalized}")
    print("PASS — repeatedly encoded path separators are recognized")
    key_validation = psql(main_db, "SELECT sirevya_private.r2_product_key_is_valid('products/owner/gallery/File.WEBP')::text || ',' || sirevya_private.r2_product_key_is_valid('branding/owner/file.webp')::text;").stdout.strip()
    assert_true(key_validation == "true,false", f"Worker/SQL key classification mismatch: {key_validation}")
    print("PASS — valid product suffix is case-insensitive; non-product prefix is rejected")

    unknown_key = f"products/unknown-owner/gallery/{'f' * 32}.webp"
    psql(main_db, "CREATE TABLE public.orders_archive_unregistered(id integer);")
    unknown = claim(main_db, unknown_key)
    assert_true(unknown.get("claimed") is False and unknown.get("verification_complete") is False and
                unknown.get("reason") == "UNREGISTERED_ORDER_ARCHIVE_SURFACE", f"unknown archive surface did not fail closed: {unknown}")
    psql(main_db, "DROP TABLE public.orders_archive_unregistered;")
    print("PASS — unregistered order-archive surface blocks deletion verification")

    check_write_guards(main_db)
    print("PASS — every registered surface rejects a new reference while deletion is claimed; deleted key remains tombstoned")
    check_upload_claim_lease(main_db)
    check_concurrent_claims(main_db)
    check_delete_first_reference_race(main_db)
    check_reference_first_delete_race(main_db)

    bad_db = create_db("bad_schema")
    apply_fixture(bad_db)
    psql(bad_db, "ALTER TABLE public.products DROP COLUMN variants;")
    bad_result = psql_file(bad_db, MIGRATION, expect=None)
    assert_true(bad_result.returncode != 0 and "products.variants" in bad_result.stderr,
                f"incompatible schema did not abort at preflight: {bad_result.stderr}")
    leftovers = psql(bad_db, "SELECT (to_regnamespace('sirevya_private') IS NULL)::text || ',' || (to_regclass('public.sirevya_claim_r2_product_image_deletion') IS NULL)::text;").stdout.strip()
    assert_true(leftovers == "true,true", f"incompatible preflight left DDL behind: {leftovers}")
    print("PASS — incompatible schema aborts before any migration DDL persists")

    bad_private_db = create_db("bad_private_state")
    apply_fixture(bad_private_db)
    psql(bad_private_db, "CREATE SCHEMA sirevya_private; CREATE TABLE sirevya_private.r2_reference_serialization(singleton_id text PRIMARY KEY CHECK(singleton_id='1'), generation bigint NOT NULL);")
    bad_private = psql_file(bad_private_db, MIGRATION, expect=None)
    assert_true(bad_private.returncode != 0 and "private r2_reference_serialization.singleton_id" in bad_private.stderr,
                f"incompatible private state table did not abort at preflight: {bad_private.stderr}")
    leftovers_private = psql(bad_private_db, "SELECT (to_regclass('sirevya_private.r2_product_image_state') IS NULL)::text || ',' || (to_regprocedure('public.sirevya_claim_r2_product_image_deletion(text,uuid)') IS NULL)::text;").stdout.strip()
    assert_true(leftovers_private == "true,true", f"private preflight left migration DDL behind: {leftovers_private}")
    print("PASS — incompatible private state schema aborts before further DDL")

    failure_db = create_db("query_failure")
    apply_fixture(failure_db)
    apply_migration_twice(failure_db)
    psql(failure_db, "DROP TABLE public.web_order_tracking CASCADE;")
    failed_key = f"products/fail-owner/gallery/{'9' * 32}.webp"
    failed = psql(failure_db,
                  f"SELECT set_config('request.jwt.claim.sub',{sql_literal(ADMIN)},false); "
                  f"SELECT public.sirevya_claim_r2_product_image_deletion({sql_literal(failed_key)},{sql_literal(str(uuid.uuid4()))}::uuid);",
                  expect=None)
    assert_true(failed.returncode != 0 and "web_order_tracking" in failed.stderr,
                f"reference query failure did not abort claim: {failed.stderr}")
    state_count = psql(failure_db, f"SELECT count(*) FROM sirevya_private.r2_product_image_state WHERE object_key={sql_literal(failed_key)};").stdout.strip()
    assert_true(state_count == "0", f"query failure left a deletion claim state: {state_count}")
    print("PASS — missing reference source makes claim RPC fail, with no deletion state")

    auth_fail = psql(main_db,
                     f"SELECT set_config('request.jwt.claim.sub',{sql_literal(NON_ADMIN)},false); "
                     f"SELECT public.sirevya_claim_r2_product_image_deletion('products/auth-owner/gallery/auth.webp',{sql_literal(str(uuid.uuid4()))}::uuid);",
                     expect=None)
    assert_true(auth_fail.returncode != 0 and "authenticated store admin" in auth_fail.stderr,
                f"non-admin was not denied by RPC: {auth_fail.stderr}")
    print("PASS — invalid/non-admin session is denied")

    print("RESULT: all PostgreSQL scratch assertions passed; no remote systems were contacted")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    finally:
        cleanup()
