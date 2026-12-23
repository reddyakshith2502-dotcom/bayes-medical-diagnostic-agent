# Practical 2: Bayesian Medical Diagnostic Agent (Google ADK)

An AI agent built with the **Google Agent Development Kit (ADK)** and the **Gemini API** that applies **Bayes' theorem** to medical diagnostic testing using exact, auditable Python tool calls.

## Project Structure

```text
bayes_medical_agent/
├── bayes_agent/
│   ├── __init__.py       # Exposes root_agent for `adk web` / `adk run`
│   ├── agent.py          # Google ADK LLM Agent definition & instructions
│   └── bayes_tools.py    # Deterministic Bayes' theorem math tools
├── run_agent.py          # Standalone interactive & one-shot CLI runner
├── test_bayes_tools.py   # Unit tests verifying Bayesian math & edge cases
├── requirements.txt      # Dependencies (google-adk, google-genai, python-dotenv)
├── .env.example          # Environment variable template
└── .env                  # Put your GOOGLE_API_KEY here (git-ignored)
```

## Capabilities

1. **Single-Test Bayesian Diagnosis (`calculate_bayesian_diagnosis`)**
   - Computes **PPV** $P(D \mid T^+)$, **NPV** $P(\neg D \mid T^-)$, residual risk $P(D \mid T^-)$, and likelihood ratios ($\text{LR}^+$, $\text{LR}^-$)
   - Shows the full Bayes' theorem substitution step by step
   - Produces a natural-frequency confusion matrix (TP, FP, FN, TN) for any cohort size (default 10,000)
   - Flags the **base-rate fallacy** when a highly sensitive/specific test still yields PPV < 50%
2. **Sequential Bayesian Updating (`calculate_sequential_tests`)**
   - Updates disease probability across multiple independent consecutive tests
3. **Prevalence Sensitivity Analysis (`sensitivity_analysis`)**
   - Compares PPV and NPV across different prevalence levels (e.g., general screening vs. high-risk clinic)

## Setup

1. Open `.env` and add your Gemini API key (from https://aistudio.google.com/app/apikey):
   ```env
   GOOGLE_API_KEY=your_actual_gemini_api_key
   GOOGLE_GENAI_USE_VERTEXAI=FALSE
   GEMINI_MODEL=gemini-3.8-flash
   ```

2. Activate the virtual environment (Windows PowerShell):
   ```powershell
   cd bayes_medical_agent
   .\.venv\Scripts\Activate.ps1
   ```
   *(If you need to recreate it: `python -m venv .venv; .\.venv\Scripts\Activate.ps1; pip install -r requirements.txt`)*

## Running the Agent

### Option A: Interactive Web Studio (Recommended)
```powershell
.\.venv\Scripts\python.exe web_app.py
```
Then open **http://127.0.0.1:8000** in your browser. The interactive Bayes' theorem calculator, confusion matrix, prevalence-vs-PPV curve, and sequential test updater work immediately offline — and the **Google ADK AI Agent** chat panel works live once you set `GOOGLE_API_KEY` (either in `.env` or via the top-right **Configure API Key** button for the current session).

### Option B: Google ADK Web UI (native dev trace UI)
```powershell
adk web
```
Open the localhost URL printed in the terminal, select `bayes_agent`, and chat with it (with live tool-call traces).

### Option C: Google ADK CLI
```powershell
adk run bayes_agent
```

### Option D: Standalone Python Runner
```powershell
# Interactive chat
python run_agent.py

# Single-shot query
python run_agent.py "A test has 99% sensitivity, 95% specificity, and 1% disease prevalence. The patient tested positive. What is the probability they actually have the disease?"
```

## Example Prompts

- *"A diagnostic test has 99% sensitivity, 95% specificity, and the disease prevalence is 1%. A patient tests positive. What is the probability they actually have the disease?"*
- *"Using the same test (99% sensitivity, 95% specificity, 1% prevalence), what if the patient gets two positive tests in a row?"*
- *"Compare PPV and NPV for a test with 95% sensitivity and 95% specificity across prevalences of 0.1%, 1%, 10%, and 50%."*
- *"If the test result is negative instead (sensitivity 0.90, specificity 0.98, prevalence 0.05), what is the residual risk?"*

## Running Unit Tests

```powershell
python -m unittest test_bayes_tools.py -v
```
