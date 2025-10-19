import Stripe from 'stripe';

// ============================================
// STRIPE PAYMENT
// ============================================

export async function createStripePaymentIntent(
  apiKey: string,
  amount: number,
  currency: string,
  orderId: number,
  customerEmail: string
): Promise<{ clientSecret: string; paymentIntentId: string }> {
  const stripe = new Stripe(apiKey, {
    apiVersion: '2024-12-18.acacia'
  });

  const paymentIntent = await stripe.paymentIntents.create({
    amount: Math.round(amount * 100), // Convert to cents
    currency: currency.toLowerCase(),
    metadata: {
      order_id: orderId.toString()
    },
    receipt_email: customerEmail,
    automatic_payment_methods: {
      enabled: true
    }
  });

  return {
    clientSecret: paymentIntent.client_secret!,
    paymentIntentId: paymentIntent.id
  };
}

export async function verifyStripePayment(
  apiKey: string,
  paymentIntentId: string
): Promise<boolean> {
  const stripe = new Stripe(apiKey, {
    apiVersion: '2024-12-18.acacia'
  });

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
  return paymentIntent.status === 'succeeded';
}

// ============================================
// RAZORPAY PAYMENT (for Indian/Middle East markets)
// ============================================

export async function createRazorpayOrder(
  keyId: string,
  keySecret: string,
  amount: number,
  currency: string,
  orderId: number
): Promise<{ razorpay_order_id: string; amount: number; currency: string }> {
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: Math.round(amount * 100), // Razorpay uses paise
      currency: currency.toUpperCase(),
      receipt: `order_${orderId}`,
      notes: {
        order_id: orderId.toString()
      }
    })
  });

  const data = await response.json();

  return {
    razorpay_order_id: data.id,
    amount: data.amount,
    currency: data.currency
  };
}

export async function verifyRazorpaySignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string
): Promise<boolean> {
  const crypto = require('crypto');
  const text = `${orderId}|${paymentId}`;
  const generated_signature = crypto
    .createHmac('sha256', keySecret)
    .update(text)
    .digest('hex');

  return generated_signature === signature;
}

// ============================================
// CURRENCY CONVERSION
// ============================================

export const CURRENCY_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.67,
  INR: 83.12,
  BRL: 4.97,
  CAD: 1.35,
  AUD: 1.52
};

export function convertCurrency(amount: number, from: string, to: string): number {
  const usdAmount = amount / CURRENCY_RATES[from];
  return usdAmount * CURRENCY_RATES[to];
}

export function getCurrencyByCountry(country: string): string {
  const currencyMap: Record<string, string> = {
    US: 'USD',
    CA: 'USD',
    MX: 'USD',
    GB: 'GBP',
    FR: 'EUR',
    DE: 'EUR',
    IT: 'EUR',
    ES: 'EUR',
    NL: 'EUR',
    BE: 'EUR',
    CH: 'EUR',
    AE: 'AED',
    SA: 'AED',
    QA: 'AED',
    KW: 'AED',
    BH: 'AED',
    OM: 'AED',
    IN: 'INR',
    BR: 'BRL',
    AR: 'USD',
    CL: 'USD',
    AU: 'AUD',
    NZ: 'AUD'
  };

  return currencyMap[country] || 'USD';
}
