import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  computeMidtransSignature,
  getMidtransConfig,
  isMidtransTestNotificationOrderId,
  verifyMidtransWebhookSignature,
} from '../utils/paymentService.js'

const DUMMY_SERVER_KEY = 'SB-Mid-server-UNITTEST_KEY_1234567890'
const DUMMY_SIG_SECRET = 'SB-Mid-sig-UNITTEST_SECRET_9876543210'

function sha512(str) {
  return crypto.createHash('sha512').update(str, 'utf-8').digest('hex')
}

test('computeMidtransSignature matches official Midtrans SHA512(order_id+status_code+gross_amount+key)', () => {
  const orderId = 'EQ-MID-1796924314410-3745'
  const statusCode = '200'
  const grossAmount = '6000.00'

  const expected = sha512(`${orderId}${statusCode}${grossAmount}${DUMMY_SERVER_KEY}`)
  const actual = computeMidtransSignature(orderId, statusCode, grossAmount, DUMMY_SERVER_KEY)
  assert.equal(actual, expected)
  assert.equal(actual.length, 128)
})

test('verifyMidtransWebhookSignature accepts valid settlement & pending signatures and preserves gross_amount decimals', () => {
  const orderId = 'EQ-MID-1796924314410-3745'
  const sigSettlement = sha512(`${orderId}2006000.00${DUMMY_SERVER_KEY}`)
  const sigPending = sha512(`${orderId}2016000.00${DUMMY_SERVER_KEY}`)

  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '6000.00',
      signatureKey: sigSettlement,
      serverKey: DUMMY_SERVER_KEY,
    }),
    true
  )

  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '201',
      grossAmount: '6000.00',
      signatureKey: sigPending,
      serverKey: DUMMY_SERVER_KEY,
    }),
    true
  )

  // Changing decimal format ("6000" instead of "6000.00") must NOT match
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '6000',
      signatureKey: sigSettlement,
      serverKey: DUMMY_SERVER_KEY,
    }),
    false
  )
})

test('verifyMidtransWebhookSignature supports separate MIDTRANS_SIGNATURE_SECRET_KEY alongside Server Key', () => {
  const orderId = 'payment_notif_test_G12345_001'
  const sigFromSecret = sha512(`${orderId}20010000.00${DUMMY_SIG_SECRET}`)

  // Without signatureSecretKey, signature from dedicated secret must fail
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: sigFromSecret,
      serverKey: DUMMY_SERVER_KEY,
    }),
    false
  )

  // With signatureSecretKey configured, signature must pass
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: sigFromSecret,
      serverKey: DUMMY_SERVER_KEY,
      signatureSecretKey: DUMMY_SIG_SECRET,
    }),
    true
  )
})

test('verifyMidtransWebhookSignature rejects invalid, tampered, wrong-key, or incomplete signatures', () => {
  const orderId = 'EQ-MID-1796924314410-3745'
  const validSig = sha512(`${orderId}2006000.00${DUMMY_SERVER_KEY}`)

  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '6000.00',
      signatureKey: '0'.repeat(128),
      serverKey: DUMMY_SERVER_KEY,
      signatureSecretKey: DUMMY_SIG_SECRET,
    }),
    false
  )

  // Wrong status code
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '201',
      grossAmount: '6000.00',
      signatureKey: validSig,
      serverKey: DUMMY_SERVER_KEY,
    }),
    false
  )

  // Wrong server key
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId,
      statusCode: '200',
      grossAmount: '6000.00',
      signatureKey: validSig,
      serverKey: 'SB-Mid-server-OTHER_WRONG_KEY',
    }),
    false
  )

  // Missing fields
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId: '',
      statusCode: '200',
      grossAmount: '6000.00',
      signatureKey: validSig,
      serverKey: DUMMY_SERVER_KEY,
    }),
    false
  )
})

test('getMidtransConfig strips accidental whitespace and surrounding quotes without altering key body', () => {
  const prevServer = process.env.MIDTRANS_SERVER_KEY
  const prevClient = process.env.MIDTRANS_CLIENT_KEY
  const prevSig = process.env.MIDTRANS_SIGNATURE_SECRET_KEY
  const prevProd = process.env.MIDTRANS_IS_PRODUCTION

  try {
    process.env.MIDTRANS_SERVER_KEY = `  "${DUMMY_SERVER_KEY}" \n`
    process.env.MIDTRANS_CLIENT_KEY = `'SB-Mid-client-TEST'`
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = ` "${DUMMY_SIG_SECRET}" `
    process.env.MIDTRANS_IS_PRODUCTION = 'false'

    const cfg = getMidtransConfig()
    assert.equal(cfg.serverKey, DUMMY_SERVER_KEY)
    assert.equal(cfg.clientKey, 'SB-Mid-client-TEST')
    assert.equal(cfg.signatureSecretKey, DUMMY_SIG_SECRET)
    assert.equal(cfg.isProduction, false)
    assert.equal(cfg.hasValidKeys, true)
  } finally {
    if (prevServer === undefined) delete process.env.MIDTRANS_SERVER_KEY
    else process.env.MIDTRANS_SERVER_KEY = prevServer
    if (prevClient === undefined) delete process.env.MIDTRANS_CLIENT_KEY
    else process.env.MIDTRANS_CLIENT_KEY = prevClient
    if (prevSig === undefined) delete process.env.MIDTRANS_SIGNATURE_SECRET_KEY
    else process.env.MIDTRANS_SIGNATURE_SECRET_KEY = prevSig
    if (prevProd === undefined) delete process.env.MIDTRANS_IS_PRODUCTION
    else process.env.MIDTRANS_IS_PRODUCTION = prevProd
  }
})

test('isMidtransTestNotificationOrderId matches only official Midtrans test notification prefix', () => {
  assert.equal(isMidtransTestNotificationOrderId('payment_notif_test_G123456'), true)
  assert.equal(isMidtransTestNotificationOrderId('EQ-MID-1796924314410-3745'), false)
  assert.equal(isMidtransTestNotificationOrderId(''), false)
})
