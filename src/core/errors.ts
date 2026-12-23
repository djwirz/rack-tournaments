export interface AuthLikeError {
  status?: number | undefined;
  code?: string | undefined;
}

export type SignInStep = 'send' | 'verify';

/**
 * Friendly text for a failed sign-in step. It never repeats the server's message, which can echo
 * the phone number (ADR 0004).
 */
export function signInMessage(step: SignInStep, error: AuthLikeError): string {
  const code = error.code ?? '';
  if (code === 'captcha_failed') return 'The check did not pass. Please try again.';
  if (error.status === 429 || code.includes('rate_limit')) {
    return step === 'send'
      ? 'Too many codes requested. Please wait a while before trying again.'
      : 'Too many attempts. Please wait a while before trying again.';
  }
  if (step === 'verify')
    return 'That code did not work. Check it and try again, or ask for a new one.';
  return 'We could not send a code. Check the number and try again.';
}

/** For an invite link's guest sign-in. Never shows the server's own message. */
export function guestMessage(error: AuthLikeError): string {
  const code = error.code ?? '';
  if (code === 'captcha_failed') return 'The check did not pass. Please try again.';
  if (error.status === 429 || code.includes('rate_limit'))
    return 'Too many tries from this connection. Please wait a while and try again.';
  return 'We could not set you up. Try the link again, or ask the director for a new one.';
}
