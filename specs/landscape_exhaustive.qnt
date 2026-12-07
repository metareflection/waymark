// Finite-bound exhaustive TLC verification instance for Waymark.
module landscape_exhaustive {
  import landscape_protocol(
    MAX_ASSUMPTIONS = 1,
    MAX_OPTIONS = 2,
    MAX_DECISIONS = 2,
    MAX_STEERS = 1,
    MAX_REV = 7
  ).* from "./landscape"
}
