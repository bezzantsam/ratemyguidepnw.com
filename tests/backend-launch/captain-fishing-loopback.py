"""Minimal Auth/RPC fixture for the approved captain browser journey; loopback only."""
import json
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

socket, port_file = sys.argv[1:]
actor = "00000000-0000-0000-0000-000000000005"
user = {"id": actor, "aud": "authenticated", "role": "authenticated",
        "email": "owner@example.invalid", "email_confirmed_at": "2026-01-01T00:00:00Z",
        "app_metadata": {}, "user_metadata": {}}

class Fixture(BaseHTTPRequestHandler):
    def reply(self, value, status=200):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/auth/v1/user" and self.headers.get("Authorization") == "Bearer fixture-owner":
            self.reply(user)
        else:
            self.reply({}, 403)

    def do_POST(self):
        queries = {
            "/rest/v1/rpc/rmg_own_captain_fishing_draft_v1": "public.rmg_own_captain_fishing_draft_v1(:'state',:'source')",
            "/rest/v1/rpc/rmg_save_captain_fishing_draft_v1": """public.rmg_save_captain_fishing_draft_v1(:'state',:'source',
                ARRAY(SELECT jsonb_array_elements_text(:'methods'::jsonb)),ARRAY(SELECT jsonb_array_elements_text(:'gear'::jsonb)),:'revision'::integer)""",
        }
        if self.path not in queries or self.headers.get("Authorization") != "Bearer fixture-owner":
            self.reply({}, 403)
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        params = dict(state=data["p_jurisdiction"], source=data["p_source_id"], methods=json.dumps(data.get("p_methods", [])),
                      gear=json.dumps(data.get("p_gear", [])), revision=data.get("p_revision", 0))
        cli = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-p", "54532", "-U", "qa", "-d", "postgres"]
        for key, value in params.items():
            cli.extend(["-v", f"{key}={value}"])
        command = f"SET ROLE authenticated; SET request.jwt.claim.sub='{actor}'; SELECT {queries[self.path]};"
        result = subprocess.run(cli, input=command, text=True, capture_output=True)
        if result.returncode:
            print(result.stderr, file=sys.stderr)
            self.reply({"code": "XX000"}, 400)
        else:
            self.reply(json.loads(result.stdout))

server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
Path(port_file).write_text(str(server.server_port))
server.serve_forever()
