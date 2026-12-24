// One password rule for the browser and the server.
//
// Keep this in step with Supabase → Authentication → Sign In / Providers →
// Email: "Minimum password length" = 8 and "Password requirements" =
// lowercase, uppercase, digits and symbols. Signup and password reset go
// straight to Supabase, so Supabase enforces it there; this copy gives users
// a clear message before the request, and guards the server's own routes.

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

// The symbol set Supabase accepts for "symbols".
const SYMBOL_RE = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/;

export const PASSWORD_RULES_TEXT =
  `At least ${PASSWORD_MIN_LENGTH} characters, with an uppercase letter, a lowercase letter, a number and a symbol.`;

export function validatePasswordPolicy(password: string): { valid: boolean; message: string } {
  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    return { valid: false, message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters long` };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { valid: false, message: `Password must not exceed ${PASSWORD_MAX_LENGTH} characters` };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter' };
  }
  if (!/\d/.test(password)) {
    return { valid: false, message: 'Password must contain at least one digit' };
  }
  if (!SYMBOL_RE.test(password)) {
    return { valid: false, message: 'Password must contain at least one special character' };
  }
  return { valid: true, message: 'Password is valid' };
}
