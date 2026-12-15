import unittest
from reward import TASKS


class Rewards(unittest.TestCase):
    def test_examples(self):
        for task,query in zip(TASKS,(
            "a<b and c<d and a<d and c<b",
            "(m-start)%1440 < (end-start)%1440",
            "0 < (b-a)%256 < 128",
            "0 < (target-prev)%60 <= (now-prev)%60")):
            self.assertEqual(task.score(query)["reward"],1)
            self.assertEqual(task.score("True")["reward"],0)
            self.assertEqual(task.score("__import__('sys')")["reward"],0)
            self.assertEqual(task.score("False")["reward"],0)
