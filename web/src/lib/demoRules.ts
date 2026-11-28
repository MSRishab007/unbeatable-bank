/**
 * The risk engine's rule weights (services/risk/config/rules.yaml), for the demo's receipts:
 * the demo shows how each rule adds to the score, which the real app keeps to itself.
 */
export const RULE_WEIGHTS: Record<string, number> = {
  DENY_LIST: 100, VELOCITY_1M: 35, VELOCITY_1H: 20, AMOUNT_ANOMALY: 30, HIGH_AMOUNT: 10, NEW_DEVICE: 20,
  NEW_PAYEE: 10, ATO_PATTERN: 40, MICRO_PROBING: 60, DORMANT_ACCOUNT: 55, ODD_HOURS: 10, STRUCTURING: 60,
  SESSION_NEW_DEVICE_LOGIN: 10, IMPOSSIBLE_TRAVEL: 40, FD_BREAK_AND_FLEE: 35, PATTERN_SIGNAL_SENDER: 30,
  MULE_PAYEE: 60, CONTACT_CHANGED: 20, CREDENTIAL_RESET: 20, PIN_LOCKED: 15, TOKEN_REUSE: 40,
};

/** The score bands: at or above each, the decision changes. */
export const BANDS = "Under 30 goes through, 30 or more asks for a code, 60 or more is held for review, 95 or more is blocked.";
