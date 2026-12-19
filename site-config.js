/*
 * Public website settings. The only donation setting is the backend URL.
 * Read STRIPE-SETUP.md to deploy the included stripe-worker and connect Stripe.
 * Never put secret API keys, passwords, or bank information in this file.
 */
window.LOLA_SITE_CONFIG = {
  donations: {
    // GitHub Pages hosts the website; this Cloudflare Worker handles Stripe checkout.
    // Configure live Stripe keys and the official HTTPS origins in Cloudflare before launch.
    apiBaseUrl: 'https://little-hall-acdblolas-foundation-donations.lolasbutterflyeffectfoundation.workers.dev'
  },
  contactEmail: 'lolasbuterflyeffectfoundation@gmail.com'
};
