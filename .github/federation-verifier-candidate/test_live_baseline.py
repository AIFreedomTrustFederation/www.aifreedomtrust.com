"""Offline baseline regression cases."""
import copy
import unittest
from live_baseline import BASE, SCRIPT, NAMESPACE, DATABASE, WORKER, verify

VERSION = "72042284-214e-47c3-9cba-384f33aae8c5"

def fixture():
    return {
        SCRIPT + "/deployments": {"deployments":[{"versions":[{"version_id":VERSION,"percentage":100}]}]},
        SCRIPT + "/versions/" + VERSION: {"id":VERSION,"resources":{"script_runtime":{"exports":{"VerifierReceipt":{"type":"durable-object","storage":"sqlite"}}}}},
        SCRIPT + "/settings": {"bindings":[{"name":"VERIFIER","type":"durable_object_namespace","namespace_id":NAMESPACE}]},
        BASE + "/workers/durable_objects/namespaces?page=1&per_page=100": [{"id":NAMESPACE,"use_sqlite":True,"class":"VerifierReceipt","script":WORKER}],
        BASE + "/workers/scripts": [{"id":WORKER,"exports":{"VerifierReceipt":{"type":"durable-object","storage":"sqlite"}}}],
        SCRIPT + "/schedules": {"schedules":[{"cron":"0 * * * *"}]},
        BASE + "/d1/database/" + DATABASE: {"uuid":DATABASE,"name":"aift-verification-receipts"},
    }

class BaselineTests(unittest.TestCase):
    def test_matching_baseline(self):
        verify(fixture().__getitem__, VERSION)
    def test_conflicts_rejected(self):
        for path, value in [
            (SCRIPT + "/deployments", {"deployments":[{"versions":[{"version_id":VERSION,"percentage":50}]}]}),
            (SCRIPT + "/versions/" + VERSION, {"runtime":{"migration_tag":"v1","exports":{}}}),
            (SCRIPT + "/settings", {"bindings":[{"name":"VERIFIER","type":"durable_object_namespace","namespace_id":"wrong"}]}),
            (BASE + "/workers/durable_objects/namespaces?page=1&per_page=100", [{"id":NAMESPACE,"use_sqlite":False}]),
            (BASE + "/d1/database/" + DATABASE, {"uuid":"wrong","name":"aift-verification-receipts"}),
        ]:
            with self.subTest(path=path):
                f=fixture()
                f[path]=value
                with self.assertRaises(ValueError):
                    verify(f.__getitem__, VERSION)
