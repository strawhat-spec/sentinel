import base64
import http.client
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class ApiTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/"test.db"
        self.http = server.create(0, self.path)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": .02}, daemon=True).start()

    def request(self, action="state", data=None, status=200, headers=None):
        client = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=25)
        self.addCleanup(client.close)
        route = action if action.startswith("/") else "/api/"+action
        client.request("GET" if data is None else "POST", route, None if data is None else json.dumps(data),
                       {"Content-Type":"application/json", **(headers or {})})
        result = client.getresponse()
        body = result.read()
        self.assertEqual(result.status, status, body[:200])
        return json.loads(body) if "application/json" in result.getheader("Content-Type") else body

    def test_pages(self):
        for path in ['/', '/events', '/audit']:
            self.assertIn(b'aria-current="page"', self.request(path))
        self.assertIn(b'fetch(', self.request('/pages.js'))
        self.request('/pages.py', status=404)

    def test_routes(self):
        self.assertIn(b"app.js", self.request("/"))
        self.assertIn(b"fetch(", self.request("/app.js"))
        self.assertIn(b"accent", self.request("/style.css"))
        self.request("/local-data/x.db", status=404)
        self.request(headers={"Origin":"https://example.org"}, status=403)
        self.request(headers={"Host":"example.org"}, status=403)
        route = next(iter(server.service.ROUTES))
        self.request(route, [], 400)
        self.request(route, {}, 415, {"Content-Type":"text/plain"})

    def test_detection(self):
        batch = [{"id":str(i),"actor":"demo","time":i,"kind":"login_failure"} for i in [60,0,20]]
        self.request("events", {"events":batch})
        self.assertEqual(self.request("events",{"events":batch})["duplicates"],3)
        self.assertEqual(len(self.request()["alerts"]),1)
        self.request("reviews",{"id":1,"decision":"False positive","note":"Synthetic"})
        self.assertEqual(self.request()["reviews"][0]["decision"],"False positive")
        self.request("events",{"events":[dict(batch[0],id="new"),{}]},422)
        self.assertEqual(self.request()["events"],3)

    def test_spike(self):
        batch = [{"id":str(i),"actor":"sample","time":i*6,"kind":"api_request"} for i in range(10)]
        self.request("events",{"events":batch[:9]})
        self.assertFalse(self.request()["alerts"])
        self.request("events",{"events":batch[9:]})
        self.assertEqual(self.request()["alerts"][0]["score"],55)
