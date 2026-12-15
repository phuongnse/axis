import unittest

from luhn import check_digit


class LuhnTests(unittest.TestCase):
    def test_the_check_digit_of_the_wikipedia_example(self):
        self.assertEqual(check_digit("7992739871"), 3)

    def test_a_short_number(self):
        self.assertEqual(check_digit("1234567"), 4)


if __name__ == "__main__":
    unittest.main()
