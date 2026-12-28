const TOUR_SEEN_KEY = "oversight-tour-seen";
// Set by the setup flow this replaced; whoever skipped that knows their way around.
const LEGACY_SKIPPED_KEY = "budget-planner-onboarding-skipped";

export function hasSeenTour(): boolean {
  try {
    return (
      localStorage.getItem(TOUR_SEEN_KEY) === "true" ||
      localStorage.getItem(LEGACY_SKIPPED_KEY) === "true"
    );
  } catch {
    return false;
  }
}

export function markTourSeen(): void {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, "true");
  } catch {
    // Storage is blocked, so the tour may show again next time.
  }
}
