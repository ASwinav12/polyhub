import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeAuthError } from "./auth-errors";

describe("describeAuthError", () => {
  it("distinguishes invalid credentials from rate limits, network failures and 500s on login", () => {
    assert.equal(
      describeAuthError({ code: "invalid_credentials", message: "Invalid login credentials", status: 400 }, "login").kind,
      "invalid_credentials",
    );
    assert.equal(
      describeAuthError({ code: "over_request_rate_limit", message: "Request rate limit reached", status: 429 }, "login").kind,
      "rate_limited",
    );
    assert.equal(describeAuthError({ message: "Failed to fetch" }, "login").kind, "network");
    assert.notEqual(describeAuthError({ message: "Internal server error", status: 500 }, "login").kind, "invalid_credentials");
  });

  it("surfaces email_not_confirmed for the resend flow", () => {
    const res = describeAuthError({ code: "email_not_confirmed", message: "Email not confirmed", status: 400 }, "login");
    assert.equal(res.kind, "unconfirmed");
  });

  it("classifies GoTrue SMTP rejections (HTTP 500) on recovery/resend/signup/email_change as email_delivery", () => {
    for (const context of ["recovery", "resend", "signup", "email_change"] as const) {
      assert.equal(
        describeAuthError(
          { code: "unexpected_failure", message: "Error sending recovery email", status: 500 },
          context,
        ).kind,
        "email_delivery",
      );
      assert.equal(
        describeAuthError({ message: "535 5.7.8 authentication failed", status: 500 }, context).kind,
        "email_delivery",
      );
    }
  });

  it("does not report email_delivery for email rate limits (429)", () => {
    assert.equal(
      describeAuthError({ code: "over_email_send_rate_limit", message: "Email rate limit exceeded", status: 429 }, "recovery").kind,
      "rate_limited",
    );
  });

  it("classifies expired sessions and weak passwords", () => {
    assert.equal(
      describeAuthError({ message: "Auth session missing!", status: 401 }, "password_update").kind,
      "session_expired",
    );
    assert.equal(
      describeAuthError({ code: "weak_password", message: "Password should be at least 8 characters", status: 422 }, "signup").kind,
      "weak_password",
    );
    assert.equal(
      describeAuthError({ code: "user_already_exists", message: "User already registered", status: 422 }, "signup").kind,
      "already_registered",
    );
  });
});
