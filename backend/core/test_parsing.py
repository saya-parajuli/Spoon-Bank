from django.test import SimpleTestCase

from core.parsing import keyword_parse


class KeywordParseTests(SimpleTestCase):
    def test_original_example_still_works(self):
        self.assertEqual(keyword_parse("Thakai lagyo, mild pain, brain fog"), {"energy": 1, "pain": 1, "focus": 1})

    def test_not_tired_is_not_low_energy(self):
        self.assertEqual(keyword_parse("I am not tired today")["energy"], 2)

    def test_not_exhausted_but_great(self):
        self.assertEqual(keyword_parse("not exhausted at all, feeling great")["energy"], 3)

    def test_great_pain_is_pain_not_energy(self):
        r = keyword_parse("great pain")
        self.assertEqual(r["pain"], 3)
        self.assertNotIn("energy", r)

    def test_cant_get_out_of_bed(self):
        self.assertEqual(keyword_parse("can't get out of bed")["energy"], 1)

    def test_clauses_stay_separate(self):
        r = keyword_parse("no pain, tired")
        self.assertEqual((r["pain"], r["energy"]), (1, 1))

    def test_not_in_pain_and_not_tired(self):
        r = keyword_parse("I am not in pain and not tired")
        self.assertEqual((r["pain"], r["energy"]), (1, 2))

    def test_all_three_low_and_severe(self):
        self.assertEqual(keyword_parse("no energy, severe pain, foggy"), {"energy": 1, "pain": 3, "focus": 1})

    def test_nepali_devanagari(self):
        r = keyword_parse("थकाइ लाग्यो, धेरै दुख्यो")
        self.assertEqual((r["energy"], r["pain"]), (1, 3))

    def test_nepali_negation(self):
        self.assertEqual(keyword_parse("थाकेको छैन")["energy"], 2)
        self.assertEqual(keyword_parse("दुखाइ छैन")["pain"], 1)
        self.assertEqual(keyword_parse("thakeko chaina")["energy"], 2)
