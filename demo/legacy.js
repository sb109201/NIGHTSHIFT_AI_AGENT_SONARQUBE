// Deliberately messy sample code. The local scan (no SonarQube configured) reports issues against it,
// so the night crew has something real to hand to Tirion. Safe to fix or delete.

const API_PASSWORD = "demo-not-a-real-password";

function parseCount(input) {
  const unused = input.trim();
  if (input == null) {
    return 0;
  }
  try {
    return Number(input);
  } catch (e) {}
  return 0;
}

function fetchStatus() {
  return fetch("http://status.example.com/health", { headers: { auth: API_PASSWORD } });
}

function describe(items) {
  let result = "";
  for (const a of items) {
    if (a.kind === "x") {
      if (a.size > 1) {
        if (a.tags.length) {
          if (a.tags.includes("y")) {
            result += a.tags.join(",");
          }
        }
      }
    }
  }
  return result;
}

module.exports = { parseCount, fetchStatus, describe };
