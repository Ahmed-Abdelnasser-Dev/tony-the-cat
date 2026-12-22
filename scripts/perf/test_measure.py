import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))


class Numbers(unittest.TestCase):
    def test_cpu_is_percent_of_one_core(self):
        import measure

        self.assertEqual(measure.cpu_percent(300, 400, 2.0, ticks_per_second=100), 50.0)

    def test_memory_counts_swapped_pages_and_nothing_else(self):
        import measure

        text = "Rss: 9000 kB\nPss: 2048 kB\nPss_Anon: 100 kB\nSwap: 4096 kB\nSwapPss: 1024 kB\n"
        self.assertEqual(measure.parse_rollup(text), 3.0)


class Replay(unittest.TestCase):
    def run_once(self):
        cmd = [sys.executable, str(HERE / "replay.py"), "--seconds", "1", "--seed", "1", "--no-wait"]
        return subprocess.run(cmd, check=True, capture_output=True).stdout

    def test_same_seed_gives_the_same_bytes(self):
        first = self.run_once()
        self.assertGreater(len(first), 1000)
        self.assertEqual(first, self.run_once())

    def test_has_nothing_from_the_real_home(self):
        self.assertNotIn(os.path.expanduser("~").encode(), self.run_once())


if __name__ == "__main__":
    unittest.main()
