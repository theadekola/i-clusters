import importlib.util
from pathlib import Path
import tempfile
import unittest
spec = importlib.util.spec_from_file_location("configure_https", Path(__file__).with_name("configure-https.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
class MigrationTests(unittest.TestCase):
    def test_lan_migration_preserves_secrets_and_is_repeatable(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / ".env"
            original = "WEB_ORIGIN=http://192.168.20.104:6002\nWEB_PORT=6002\nJWT_SECRET=keep-me\n"
            path.write_text(original)
            self.assertTrue(module.configure(path))
            result = path.read_text()
            self.assertIn("WEB_ORIGIN=https://192.168.20.104:6002", result)
            self.assertIn("WEB_PORT=6003", result)
            self.assertIn("HTTPS_PORT=6002", result)
            self.assertIn("JWT_SECRET=keep-me", result)
            self.assertEqual(path.with_name(".env.before-https-6002").read_text(), original)
            self.assertFalse(module.configure(path))
    def test_custom_ports_survive_install_and_repeated_upgrades(self):
        for scheme in ("http", "https"):
            with self.subTest(scheme=scheme), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / ".env"
                path.write_text(f"WEB_ORIGIN={scheme}://192.168.20.104\nWEB_PORT=8080\nHTTPS_PORT=8443\n")
                module.configure(path)
                self.assertIn("WEB_ORIGIN=https://192.168.20.104:8443\n", path.read_text())
                self.assertIn("WEB_PORT=8080\n", path.read_text())
                self.assertFalse(module.configure(path))

    def test_customer_private_dns_names(self):
        for host in ("controller.home.arpa", "office.internal", "lab.local"):
            with self.subTest(host=host), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / ".env"
                path.write_text(f"WEB_ORIGIN=https://{host}:6002\nWEB_PORT=6003\nHTTPS_PORT=6002\n")
                self.assertTrue(module.configure(path))
                self.assertIn("CADDY_TLS=tls internal\n", path.read_text())
                self.assertIn(f"WEB_ORIGIN=https://{host}:6002\n", path.read_text())
                self.assertFalse(module.configure(path))

    def test_public_domain_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / ".env"
            original = "WEB_ORIGIN=https://cloud.example.com\nHTTPS_PORT=443\n"
            path.write_text(original)
            self.assertFalse(module.configure(path))
            self.assertEqual(path.read_text(), original)
if __name__ == "__main__":
    unittest.main()
