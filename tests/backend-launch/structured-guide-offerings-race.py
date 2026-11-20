"""Real concurrent offering mutations on the runner's socket-only fixture."""
import os
from pathlib import Path
import selectors
import subprocess
import sys
import time

socket = Path(sys.argv[1]).resolve(strict=True)
assert socket.name.startswith('rmg-guide-offerings.') and (socket / 'data/PG_VERSION').read_text().strip() == '17'
psql = ['psql','-XAtq','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-h',str(socket),'-U','audit_owner','-d','postgres']
auth = "SET ROLE authenticated; SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000005';"


def save(expected):
    return auth + (" DO $$BEGIN PERFORM public.rmg_guide_offerings_authorized_v1('owner_save',"
                   "jsonb_build_object('jurisdiction','OR','sourceId','OG.0000001',"
                   f"'expectedRevision',{expected},'draft',jsonb_build_object('vessels','[]'::jsonb,'offerings','[]'::jsonb))); END $$;")


def query(sql):
    return subprocess.check_output([*psql,'-c',sql],text=True,timeout=8).strip()


def race(first,second,end,expected=None):
    owner=subprocess.Popen(psql,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    waiter=None
    try:
        owner.stdin.write('BEGIN;\n'+first+'\n\\echo fixture-ready\n')
        owner.stdin.flush()
        with selectors.DefaultSelector() as status:
            status.register(owner.stdout,selectors.EVENT_READ)
            assert status.select(6) and owner.stdout.readline().strip()=='fixture-ready'
        command = ['-c', second] if isinstance(second, str) else second
        waiter=subprocess.Popen([*psql,*command],env={**os.environ,'PGAPPNAME':'offerings_waiter'},
                                text=True, stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        deadline=time.monotonic()+6
        while query("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name='offerings_waiter'"
                    " AND cardinality(pg_blocking_pids(pid))>0)")!='t':
            assert time.monotonic()<deadline, 'fixture operation did not wait for its database lock'
            time.sleep(0.03)
        owner.stdin.write(end+'\n\\q\n')
        owner.stdin.flush()
        _, error=owner.communicate(timeout=8)
        assert owner.returncode==0,error
        _, error=waiter.communicate(timeout=8)
        assert (waiter.returncode!=0 and expected in error) if expected else waiter.returncode==0,error
    finally:
        for process in (owner,waiter):
            if process is not None and process.poll() is None:
                process.kill()
                process.communicate(timeout=5)


gate='UPDATE rmg_private.guide_offerings_control_v1 SET enabled='
revision="SELECT revision FROM rmg_private.guide_offerings_drafts_v1 WHERE claim_id='20000000-0000-0000-0000-000000000001'"
assert query(revision)=='2'
race(save(2),save(2),'COMMIT;',expected='P0001')
assert query(revision)=='3'
race(save(3),gate+'false WHERE singleton;','ROLLBACK;')
assert query(revision)=='3' and query('SELECT NOT enabled FROM rmg_private.guide_offerings_control_v1')=='t'
query(gate+'true WHERE singleton;')
race(gate+'false WHERE singleton;',save(3),'COMMIT;',expected='P5030')
assert query(revision)=='3'
query(gate+'true WHERE singleton;')
print('PASS concurrent owner saves admit one winner; offerings-only disable serializes in both lock orders')

# Use the exact standalone owner-run maintenance body against a populated suffix listing.
source = 'OG.0001225.F&F'
claim = '20000000-0000-0000-0000-000000000002'
neighbor = '20000000-0000-0000-0000-000000000001'
old_owner = '00000000-0000-0000-0000-000000000001'
new_owner = '00000000-0000-0000-0000-000000000003'
moderator = '00000000-0000-0000-0000-000000000004'
reason = 'Fixture: verified transfer from prior owner'
body = Path(__file__).resolve().parents[2] / 'supabase/maintenance/revoke-oregon-guide-claim.sql'


def actor(user_id):
    return f"SET ROLE authenticated; SET request.jwt.claim.sub='{user_id}';"


def input_source():
    return f"""'{{"jurisdiction":"OR","sourceId":"{source}"}}'::jsonb"""


def maintenance_args(listing=source, target=claim, operator=moderator):
    return ['-v', f'source_id={listing}', '-v', f'claim_id={target}', '-v', f'operator_id={operator}',
            '-v', f'reason={reason}']


def denied(statement, code):
    command = ['-c', statement] if isinstance(statement, str) else statement
    result = subprocess.run([*psql,*command],capture_output=True,text=True,timeout=8)
    assert result.returncode != 0 and code in result.stderr, result.stderr


normal = ['-1', *maintenance_args(), '-f', str(body)]
denied(['-1', *maintenance_args('OG.0001225'), '-f', str(body)], 'P0002')
denied(['-1', *maintenance_args(target=neighbor), '-f', str(body)], 'P0001')
denied(['-1', *maintenance_args(operator=new_owner), '-f', str(body)], '42501')
denied(['-1', *maintenance_args(), '-c', 'SET LOCAL ROLE authenticated', '-f', str(body)], '42501')
subprocess.run([*psql, *maintenance_args(), '-c', 'BEGIN', '-c',
                'UPDATE rmg_private.claim_control_v1 SET enabled=false WHERE singleton',
                '-f', str(body), '-c', 'ROLLBACK'], capture_output=True, check=True, timeout=8)
snapshot = ("SELECT jsonb_build_array("
            "(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.reviews r),"
            "(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM public.guides g),"
            "(SELECT jsonb_agg(to_jsonb(e) ORDER BY claim_id) FROM public.claim_evidence e),"
            "(SELECT public.rmg_guide_offerings_public_v1('public_batch','{\"afterSourceId\":null,\"limit\":10}')))")
before = query(snapshot)
suffix_save = actor(old_owner) + (
    "SELECT public.rmg_guide_offerings_authorized_v1('owner_save',"
    + input_source() + """||'{"expectedRevision":1,"draft":{"vessels":[],"offerings":[]}}');"""
)
query(suffix_save)
pending = query(actor(old_owner) + "SELECT public.rmg_guide_offerings_authorized_v1('owner_submit',"
                + input_source() + """||'{"expectedRevision":2}')->'proposal'->>'id';""")
assert len(pending) == 36
decide_pending = (actor(moderator) + "DO $$BEGIN PERFORM public.rmg_guide_offerings_authorized_v1('moderator_decide',"
                  f"""'{{"proposalId":"{pending}","approve":true,"reason":"Fixture verified pending approval"}}'); END $$;""")
# A write admitted first holds the guide row. Revoke in a transaction rolled back for the next case.
dry_revoke = [*maintenance_args(), '-c', 'BEGIN', '-f', str(body), '-c', 'ROLLBACK']
next_save = suffix_save.replace('"expectedRevision":1', '"expectedRevision":2')
quiet_save = next_save.replace('SELECT public.', 'DO $$BEGIN PERFORM public.') + ' END $$;'
race(quiet_save, dry_revoke, 'ROLLBACK;')
race(decide_pending, dry_revoke, 'ROLLBACK;')
# Revoke first and let an already-running moderator decision re-check after acquiring the guide row.
revoke_first = '\n'.join([
    f"\\set source_id '{source}'", f"\\set claim_id '{claim}'", f"\\set operator_id '{moderator}'",
    f"\\set reason '{reason}'", f"\\i '{body}'",
])
race(revoke_first, decide_pending, 'COMMIT;', expected='P0001')
assert query(snapshot) == before, 'revocation changed a review, guide, evidence, or approved publication'
denied(next_save, '42501')
denied(actor(old_owner) + "SELECT public.rmg_guide_offerings_authorized_v1('owner_get'," + input_source() + ");", '42501')
denied(actor(old_owner) + "SELECT public.rmg_guide_offerings_authorized_v1('owner_submit'," +
       input_source() + """||'{"expectedRevision":2}');""", '42501')
denied(normal, 'P0001')
assert query(f"SELECT revision FROM rmg_private.guide_offerings_drafts_v1 WHERE claim_id='{claim}'") == '2'
assert query("SELECT status FROM public.guide_claims WHERE id=" + f"'{neighbor}'") == 'approved'
assert query("SELECT status FROM rmg_private.guide_offerings_proposals_v1 WHERE id=" + f"'{pending}'") == 'pending'
assert query(f"""SELECT count(*) FROM public.moderation_audit WHERE actor_id='{moderator}' AND target_type='claim'
    AND target_id='{claim}' AND old_status='approved' AND new_status='denied' AND reason='Revoked {source}: {reason}'""") == '1'
replacement = query(actor(new_owner) + f"""SELECT public.rmg_submit_claim_v1('OR','{source}','Fixture successor',
    NULL,'Synthetic independently verified successor evidence')->>'id'""")
assert replacement != claim and len(replacement) == 36
assert query(actor(moderator) + f"""SELECT public.rmg_decide_claim_v1('{replacement}',true,
    'Synthetic independent successor approval')->>'status'""") == 'approved'
assert query(actor(new_owner) + "SELECT public.rmg_guide_offerings_authorized_v1('owner_get',"
             + input_source() + ")->'draft'->>'revision'") == '0'
denied(next_save, '42501')
before_rejection = query(snapshot)
assert query(actor(moderator) + "SELECT public.rmg_guide_offerings_authorized_v1('moderator_decide',"
             f"""'{{"proposalId":"{pending}","approve":false,"reason":"Claim revoked"}}')->>'status';""") == 'rejected'
assert query(snapshot) == before_rejection
print('PASS exact audited claim revocation serializes with publication in both lock orders; successor has a fresh draft')
