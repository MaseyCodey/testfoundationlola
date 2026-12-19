/* On-page donations. Card details are collected only by Stripe's embedded form. */
(() => {
  'use strict';

  const app = document.querySelector('#donation-app');
  if (!app) return;
  const byId = id => document.getElementById(id);
  const form = byId('gift-form');
  const choices = byId('gift-fields');
  const submit = byId('gift-continue');
  const error = byId('gift-error');
  const custom = byId('custom-amount');
  const summary = byId('gift-summary');
  const payment = byId('payment-step');
  const confirmation = byId('confirmation-step');
  const changeGift = byId('change-gift');
  const checkStatus = byId('check-payment');
  let settings;
  let apiBase;
  let stripe;
  let checkout;
  let sdkPromise;
  let sessionId;
  let requestId;
  let attemptSelection;
  let selectionSignature;
  let stage = 'select';
  let epoch = 0;

  function validApiBase(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value.trim());
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) return null;
      return url.href.replace(/\/$/, '');
    } catch (_) { return null; }
  }

  function money(cents) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
  }

  function amountInCents(value) {
    const text = String(value).trim();
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) return null;
    const [whole, fraction = ''] = text.split('.');
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(amount) ? amount : null;
  }

  function selection() {
    const chosen = form.querySelector('input[name="amount"]:checked')?.value;
    const amount = chosen === 'other' ? amountInCents(custom.value) : Number(chosen);
    const frequency = settings.monthlyEnabled && form.querySelector('input[name="frequency"]:checked')?.value === 'monthly' ? 'monthly' : 'once';
    return { amount, frequency };
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  function updateSelection() {
    const other = form.querySelector('input[name="amount"]:checked')?.value === 'other';
    byId('custom-amount-wrap').hidden = !other;
    custom.disabled = !other;
    const { amount, frequency } = selection();
    const nextSignature = JSON.stringify([form.querySelector('input[name="amount"]:checked')?.value, custom.value, frequency]);
    byId('monthly-explanation').hidden = frequency !== 'monthly';
    const valid = amount !== null && Number.isInteger(amount) && amount >= settings.minAmount && amount <= settings.maxAmount;
    summary.textContent = valid ? `${money(amount)} USD${frequency === 'monthly' ? ' every month' : ' · one-time gift'}` : 'Choose your gift amount.';
    submit.textContent = valid ? `Continue with ${money(amount)}${frequency === 'monthly' ? ' monthly' : ''}` : 'Continue to payment';
    if (nextSignature !== selectionSignature) showError('');
    selectionSignature = nextSignature;
  }

  function publicError(status) {
    if (status === 429) return 'Please wait a moment before trying again.';
    if (status === 400) return 'Please check your gift amount and try again.';
    return 'We could not connect to secure payments. Please try again, or contact the foundation for help.';
  }

  // Keep diagnostics useful without exposing upstream messages, keys, or client secrets.
  const diagnosticCodes = new Set([
    'not_configured', 'payment_unavailable', 'payment_connection', 'temporarily_unavailable',
    'origin_denied', 'preflight_denied', 'rate_limited', 'donation_changed', 'monthly_unavailable',
    'invalid_amount', 'invalid_frequency', 'invalid_request', 'invalid_request_id', 'invalid_session', 'invalid_json',
    'json_required', 'body_too_large', 'session_not_found', 'cancellation_pending', 'method_not_allowed', 'not_found'
  ]);

  async function api(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`${apiBase}${path}`, {
        method: body ? 'POST' : 'GET',
        mode: 'cors', credentials: 'omit', cache: 'no-store', signal: controller.signal,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        const code = diagnosticCodes.has(data?.code) ? data.code : 'unknown_error';
        const problem = new Error(publicError(response.status));
        problem.status = response.status;
        problem.code = code;
        console.warn('Donation request failed.', JSON.stringify({ route: path, status: response.status, code }));
        throw problem;
      }
      return await response.json();
    } catch (problem) {
      if (problem.name === 'AbortError' || problem instanceof TypeError || problem instanceof SyntaxError) {
        throw new Error('The payment connection is taking longer than expected. Please try again.');
      }
      throw problem;
    } finally { clearTimeout(timer); }
  }

  function loadStripe() {
    if (typeof window.Stripe === 'function') return Promise.resolve();
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(failed, 20000);
      function failed() {
        clearTimeout(timer);
        script.remove();
        sdkPromise = undefined;
        reject(new Error('The secure payment form could not load. Please try again.'));
      }
      script.src = 'https://js.stripe.com/endive/stripe.js';
      script.async = true;
      script.onload = () => {
        clearTimeout(timer);
        if (typeof window.Stripe !== 'function') return failed();
        resolve();
      };
      script.onerror = failed;
      document.head.append(script);
    });
    return sdkPromise;
  }

  function destroyCheckout() {
    if (checkout) {
      checkout.destroy();
      checkout = undefined;
    }
    byId('stripe-checkout').replaceChildren();
  }

  function showConfirmation(confirmed, data) {
    form.hidden = true;
    payment.hidden = true;
    confirmation.hidden = false;
    byId('confirmation-heading').textContent = confirmed ? 'Thank you for giving with love.' : 'Checking your donation';
    byId('confirmation-copy').textContent = confirmed
      ? `Your ${money(data.amount)} ${data.frequency === 'monthly' ? 'monthly gift is set up' : 'donation is confirmed'}. Your kindness helps carry Lola’s love forward.`
      : 'Your payment has not been confirmed here yet. Please check its status before starting another donation. You can also contact the foundation for help.';
    byId('confirmation-symbol').classList.toggle('is-confirmed', confirmed);
    byId('confirmation-symbol').textContent = confirmed ? '♥' : '…';
    checkStatus.hidden = confirmed;
    byId('give-again').hidden = !confirmed;
    byId('confirmed-monthly').hidden = !(confirmed && data.frequency === 'monthly');
    byId('confirmation-heading').focus();
  }

  function verified(data) {
    return data?.status === 'complete' && data.paymentStatus === 'paid' && data.currency === 'usd'
      && Number.isInteger(data.amount) && data.amount === attemptSelection?.amount
      && data.frequency === attemptSelection?.frequency;
  }

  async function confirmPayment() {
    if (!sessionId || stage === 'verifying' || stage === 'confirmed') return;
    stage = 'verifying';
    changeGift.disabled = true;
    checkStatus.disabled = true;
    destroyCheckout();
    showConfirmation(false);
    byId('confirmation-copy').textContent = 'We’re checking your payment securely. This usually takes a moment.';
    const thisEpoch = epoch;
    try {
      let data;
      for (let count = 0; count < 3; count++) {
        data = await api('/session-status', { sessionId });
        if (thisEpoch !== epoch) return;
        if (verified(data)) {
          stage = 'confirmed';
          showConfirmation(true, data);
          return;
        }
        if (count < 2) await new Promise(resolve => setTimeout(resolve, 1200));
      }
      stage = 'pending';
      showConfirmation(false);
    } catch (_) {
      stage = 'pending';
      showConfirmation(false);
    } finally { checkStatus.disabled = false; }
  }

  function returnToSelection() {
    destroyCheckout();
    epoch++;
    sessionId = undefined;
    requestId = undefined;
    attemptSelection = undefined;
    stage = 'select';
    confirmation.hidden = true;
    payment.hidden = true;
    form.hidden = false;
    choices.disabled = false;
    submit.disabled = false;
    changeGift.disabled = false;
    byId('payment-error').hidden = true;
    updateSelection();
    byId('gift-heading').focus();
  }

  form.addEventListener('input', () => { if (settings && stage === 'select') updateSelection(); });
  form.addEventListener('change', () => { if (settings && stage === 'select') updateSelection(); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!settings || stage !== 'select') return;
    const selected = selection();
    if (!Number.isInteger(selected.amount) || selected.amount < settings.minAmount || selected.amount > settings.maxAmount) {
      showError(`Please enter a gift from ${money(settings.minAmount)} to ${money(settings.maxAmount)} USD, using no more than two decimal places.`);
      if (!custom.disabled) custom.focus();
      return;
    }
    if (!attemptSelection || selected.amount !== attemptSelection.amount || selected.frequency !== attemptSelection.frequency) {
      requestId = crypto.randomUUID();
      attemptSelection = selected;
    }
    showError('');
    stage = 'creating';
    choices.disabled = true;
    submit.disabled = true;
    submit.textContent = 'Opening secure payment…';
    const thisEpoch = epoch;
    try {
      await loadStripe();
      if (thisEpoch !== epoch) return;
      stripe ||= window.Stripe(settings.publishableKey);
      // Create the session first so a server error is caught here, before Stripe mounts an iframe.
      const result = await api('/checkout-session', { ...attemptSelection, requestId });
      if (thisEpoch !== epoch || stage !== 'creating') return;
      if (typeof result.clientSecret !== 'string' || !/^cs_(test_|live_)?[A-Za-z0-9]+$/.test(result.sessionId || '')) {
        throw new Error('The secure payment form could not be opened. Please try again.');
      }
      sessionId = result.sessionId;
      const createdCheckout = await stripe.createEmbeddedCheckoutPage({
        fetchClientSecret: async () => result.clientSecret,
        onComplete: () => { if (thisEpoch === epoch) void confirmPayment(); }
      });
      // A recovered idempotent session can complete before initialization resolves.
      // Never remount a form after its callback has started verifying the payment.
      if (thisEpoch !== epoch || stage !== 'creating') { createdCheckout.destroy(); return; }
      checkout = createdCheckout;
      form.hidden = true;
      payment.hidden = false;
      byId('payment-summary').textContent = `${money(attemptSelection.amount)} USD${attemptSelection.frequency === 'monthly' ? ' every month until canceled' : ' · one-time gift'}`;
      stage = 'payment';
      checkout.mount('#stripe-checkout');
      if (stage === 'payment') {
        changeGift.disabled = false;
        byId('payment-heading').focus();
      }
    } catch (problem) {
      if (thisEpoch !== epoch || ['verifying', 'pending', 'confirmed'].includes(stage)) return;
      destroyCheckout();
      stage = 'select';
      form.hidden = false;
      payment.hidden = true;
      choices.disabled = false;
      submit.disabled = false;
      updateSelection();
      showError(problem.message || 'The secure payment form could not be opened. Please try again.');
      error.focus();
    }
  });

  changeGift.addEventListener('click', async () => {
    if (stage !== 'payment' || !sessionId) return;
    stage = 'cancelling';
    changeGift.disabled = true;
    byId('payment-error').hidden = true;
    try {
      const data = await api('/cancel-session', { sessionId });
      if (stage === 'verifying' || stage === 'confirmed') return;
      if (data.status === 'expired' && data.paymentStatus !== 'paid') returnToSelection();
      else await confirmPayment();
    } catch (_) {
      if (stage === 'verifying' || stage === 'confirmed') return;
      stage = 'payment';
      byId('payment-error').textContent = 'We could not close this payment form yet. Please try again before starting a different gift.';
      byId('payment-error').hidden = false;
      changeGift.disabled = false;
    }
  });
  checkStatus.addEventListener('click', () => { void confirmPayment(); });
  byId('give-again').addEventListener('click', returnToSelection);

  async function initialize() {
    apiBase = validApiBase(window.LOLA_SITE_CONFIG?.donations?.apiBaseUrl);
    if (!apiBase) return;
    byId('donation-unavailable').hidden = true;
    byId('donation-loading').hidden = false;
    try {
      const data = await api('/config');
      if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(data.publishableKey || '') || data.currency !== 'usd'
          || !Number.isInteger(data.minAmount) || !Number.isInteger(data.maxAmount)
          || data.minAmount < 1 || data.maxAmount < data.minAmount || data.maxAmount > 1000000
          || typeof data.monthlyEnabled !== 'boolean' || typeof data.testMode !== 'boolean'
          || data.publishableKey.startsWith('pk_test_') !== data.testMode) throw new Error('Invalid payment configuration');
      settings = data;
      byId('giving-frequency').hidden = !data.monthlyEnabled;
      byId('test-mode-note').hidden = !data.testMode;
      byId('amount-help').textContent = `USD · ${money(data.minAmount)}–${money(data.maxAmount)} per gift`;
      const params = new URLSearchParams(window.location.search);
      const proposed = params.get('amount');
      if (proposed) {
        const cents = amountInCents(proposed);
        if (cents !== null && cents >= data.minAmount && cents <= data.maxAmount) {
          const preset = form.querySelector(`input[name="amount"][value="${cents}"]`);
          if (preset) preset.checked = true;
          else { byId('amount-other').checked = true; custom.value = proposed; }
        }
      }
      // Monthly gifts are always an explicit on-page choice, never a URL default.
      byId('frequency-once').checked = true;
      updateSelection();
      form.hidden = false;
    } catch (_) {
      byId('donation-unavailable').hidden = false;
      byId('unavailable-copy').textContent = 'Online giving is temporarily unavailable. Please contact the foundation for current ways to give.';
    } finally { byId('donation-loading').hidden = true; }
  }
  void initialize();
})();
