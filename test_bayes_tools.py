"""Unit tests for the deterministic Bayes' theorem medical diagnostic tools."""

import unittest

from bayes_agent.bayes_tools import (
    calculate_bayesian_diagnosis,
    calculate_sequential_tests,
    sensitivity_analysis,
)


class TestBayesTools(unittest.TestCase):
    def test_classic_base_rate_fallacy_positive_test(self):
        # Classic example: Sensitivity=99%, Specificity=95%, Prevalence=1%
        # P(T+) = 0.99*0.01 + 0.05*0.99 = 0.0099 + 0.0495 = 0.0594
        # PPV   = 0.0099 / 0.0594 = 1/6 = 0.166667 (16.67%)
        res = calculate_bayesian_diagnosis(
            sensitivity=0.99,
            specificity=0.95,
            prevalence=0.01,
            test_result="positive",
            population_size=10000,
        )
        self.assertEqual(res["status"], "success")
        self.assertAlmostEqual(res["total_probabilities"]["p_positive"], 0.0594, places=6)
        self.assertAlmostEqual(res["posterior_results"]["positive_predictive_value_ppv"], 1 / 6, places=5)
        self.assertTrue(res["base_rate_fallacy_alert"])
        self.assertAlmostEqual(res["natural_frequencies"]["true_positives_tp"], 99.0, places=2)
        self.assertAlmostEqual(res["natural_frequencies"]["false_positives_fp"], 495.0, places=2)
        self.assertAlmostEqual(res["likelihood_ratios"]["lr_positive"], 19.8, places=4)

    def test_negative_test_npv_and_residual_risk(self):
        res = calculate_bayesian_diagnosis(
            sensitivity=0.99,
            specificity=0.95,
            prevalence=0.01,
            test_result="negative",
        )
        self.assertEqual(res["status"], "success")
        # P(T-) = 0.01*0.01 + 0.95*0.99 = 0.0001 + 0.9405 = 0.9406
        expected_residual = 0.0001 / 0.9406
        expected_npv = 0.9405 / 0.9406
        self.assertAlmostEqual(
            res["posterior_results"]["requested_posterior_disease_probability"],
            expected_residual,
            places=6,
        )
        self.assertAlmostEqual(
            res["posterior_results"]["negative_predictive_value_npv"],
            expected_npv,
            places=6,
        )

    def test_percentage_mode(self):
        res = calculate_bayesian_diagnosis(
            sensitivity=99,
            specificity=95,
            prevalence=1,
            is_percentage=True,
        )
        self.assertEqual(res["status"], "success")
        self.assertAlmostEqual(res["posterior_results"]["positive_predictive_value_ppv"], 1 / 6, places=5)

    def test_invalid_inputs_return_error(self):
        res = calculate_bayesian_diagnosis(sensitivity=1.2, specificity=0.9, prevalence=0.01)
        self.assertEqual(res["status"], "error")

        res2 = calculate_bayesian_diagnosis(
            sensitivity=0.9, specificity=0.9, prevalence=0.01, test_result="unknown"
        )
        self.assertEqual(res2["status"], "error")

    def test_zero_probability_observation_handled_safely(self):
        # Prevalence=0, Specificity=1 -> P(T+) = 0, so PPV is None (not ZeroDivisionError)
        res = calculate_bayesian_diagnosis(
            sensitivity=0.95, specificity=1.0, prevalence=0.0, test_result="positive"
        )
        self.assertEqual(res["status"], "success")
        self.assertIsNone(res["posterior_results"]["positive_predictive_value_ppv"])

    def test_sequential_two_positive_tests(self):
        # Test 1 posterior: 1/6; Test 2 posterior: (0.99 * 1/6) / (0.99 * 1/6 + 0.05 * 5/6)
        # = 0.99 / (0.99 + 0.25) = 0.99 / 1.24 = 0.798387
        res = calculate_sequential_tests(
            sensitivity=0.99,
            specificity=0.95,
            prior_prevalence=0.01,
            test_results=["positive", "positive"],
        )
        self.assertEqual(res["status"], "success")
        self.assertEqual(len(res["steps"]), 2)
        self.assertAlmostEqual(res["final_posterior_probability"], 0.99 / 1.24, places=5)

    def test_sensitivity_analysis(self):
        res = sensitivity_analysis(
            sensitivity=0.95,
            specificity=0.95,
            prevalence_values=[0.001, 0.01, 0.1, 0.5],
        )
        self.assertEqual(res["status"], "success")
        ppvs = [row["ppv"] for row in res["comparison_table"]]
        # PPV strictly increases with prevalence when sensitivity + specificity > 1
        self.assertTrue(all(ppvs[i] < ppvs[i + 1] for i in range(len(ppvs) - 1)))
        self.assertAlmostEqual(ppvs[-1], 0.95, places=6)


if __name__ == "__main__":
    unittest.main()
