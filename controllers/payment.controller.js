import crypto from "crypto"
import fs from "fs"
import Razorpay from "razorpay"
import catchAsync from "../errors/async.js"
import { generateReceipt } from "../generate_reciept.js"
import { Contribution } from "../models/Contribution.js"
import { Donation } from "../models/Donation.js"
import { Member } from "../models/Member.js"
import { Payment, PaymentStatus } from "../models/Payment.js"
import { Receipt } from "../models/Receipt.js"
import { contributionReceivedEmail, donationReceivedEmail } from "../utility/emails.js"
import { sendEmailFromServer } from "../utility/mailer.js"
import { generateBillNo } from "../utils/billNo.js"
import { getFormattedDate, saveContribution } from "./contribution.controller.js"
import { saveDonation } from "./donation.controller.js"
process.env.NODE_ENV !== 'production' && process.loadEnvFile()

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
})

const getPaymentSignature = body => crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex')

export const PaymentIntent = { CONTRIBUTION: 'contribution', DONATION: 'donation' }

export const paymentOrderHandler = catchAsync(async (req, res) => {
    const { amount, intent } = req.body
    const order = await razorpay.orders.create({
        amount: amount * 100,
        currency: 'INR',
        receipt: `order_rcpt_${Date.now()}`,
        notes: { intent }
    })
    req.body.intent = intent
    req.body.orderId = order.id
    req.body.status = PaymentStatus.PENDING
    await savePaymentDetails(req)
    res.status(201).json({
        success: true,
        message: 'Payment order initiated.',
        data: { order }
    })
})

export const paymentVerificationHandler = catchAsync(async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body
    const body = razorpay_order_id + '|' + razorpay_payment_id
    if (getPaymentSignature(body) !== razorpay_signature) {
        throw new Error('We could not verify your payment.')
    }
    req.body.orderId = razorpay_order_id
    req.body.paymentId = razorpay_payment_id
    req.body.status = PaymentStatus.COMPLETED
    const payment = await savePaymentDetails(req)
    res.status(200).json({
        success: true,
        message: 'Payment verified successfully.',
        data: { payment }
    })
})

export const razorpayWebhookHandler = catchAsync(async (req, res) => {
    const body = JSON.stringify(req.body)
    const { event, payload } = req.body
    const { order_id, id, notes } = payload.payment.entity
    req.body.orderId = order_id
    req.body.paymentId = id
    req.body.intent = notes.intent
    if (getPaymentSignature(body) !== req.headers['x-razorpay-signature']) {
        throw new Error('We could not verify your payment.')
    }
    switch (event) {
        case 'payment.captured':
            req.body.status = PaymentStatus.COMPLETED
            break
        case 'payment.failed':
            req.body.status = PaymentStatus.FAILED
            break
        default:
            throw new Error('Invalid payment event detected.')
    }
    await savePaymentDetails(req, true)
    res.status(200).json({
        success: true,
        message: 'Payment verified successfully.'
    })
})

export const savePaymentDetails = async (req, mailable = false) => {
    const { intent, orderId, paymentId, status } = req.body
    const payment = await Payment.findOneAndUpdate(
        { orderId },
        { orderId, paymentId, status },
        { new: true, upsert: true }
    )
    if (status === PaymentStatus.FAILED) return
    req.body.payment = payment._id
    switch (intent) {
        case PaymentIntent.CONTRIBUTION:
            if (status === PaymentStatus.COMPLETED) {
                const { contributor, amount: contribution, startDate, endDate, contributedOn } = await Contribution.findOne({ payment: payment._id }).populate('contributor')
                await Member.findByIdAndUpdate(contributor._id, { lastContributionOn: endDate })
                if (mailable) {
                    const existingReceipt = await Receipt.findOne({ payment: payment._id });
                    if (existingReceipt) return;

                    const billNo = await generateBillNo("MC");

                    const start = getFormattedDate(startDate);
                    const end = getFormattedDate(endDate);

                    const cause =
                        start === end
                            ? `Contribution for ${start}`
                            : `Contribution from ${start} to ${end}`;

                    const formattedAmount = Number(contribution || 0).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                    });

                    // ✅ Save Receipt FIRST
                    const receipt = await Receipt.create({
                        billNo,
                        issueDate: payment.createdAt,
                        name: `${contributor.firstname} ${contributor.lastname}`,
                        intent: "contribution",
                        cause,
                        amount: contribution,
                        payment: payment._id
                    });

                    // ✅ Generate PDF
                    const pdfPath = await generateReceipt({
                        templatePath: "template.pdf",
                        name: receipt.name,
                        mode: "Online",
                        cause,
                        amount: formattedAmount,
                        billNo,
                        date: new Date(payment.createdAt).toLocaleDateString("en-IN")
                    });

                    // ✅ Send Email
                    await sendEmailFromServer(
                        contributor.email,
                        'Contribution Received',
                        contributionReceivedEmail(
                            contributor.firstname,
                            contribution,
                            start,
                            end,
                            paymentId
                        ),
                        [
                            {
                                filename: `${billNo}.pdf`,
                                data: fs.createReadStream(pdfPath)
                            }
                        ]
                    );
                }
            } else await saveContribution(req)
            break
        case PaymentIntent.DONATION:
            if (status === PaymentStatus.COMPLETED) {

                const donationData = await Donation
                    .findOne({ payment: payment._id })
                    .populate('payment');

                const { name, email, amount: donation, subjectedTo, payment: paymentDoc } = donationData;

                if (mailable) {

                    const existingReceipt = await Receipt.findOne({ payment: payment._id });
                    if (existingReceipt) return;

                    const myDict = {
                        "project udaan": "UD",
                        "sunshine": "SU",
                        "project suraksha": "SK",
                        "agomonir ahobane":"AA",
                        "winter's smile":"WS",
                        "charity": "GD"
                    };

                    const key = subjectedTo?.toLowerCase().trim();
                    const prefix = myDict[key] || "OT";

                    const billNo = await generateBillNo(prefix);

                    const cause = `Donation for ${subjectedTo}`;

                    const formattedAmount = Number(donation || 0).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                    });

                    const paymentDate = paymentDoc?.createdAt
                        ? new Date(paymentDoc.createdAt).toLocaleDateString("en-IN")
                        : new Date().toLocaleDateString("en-IN");

                    // ✅ Save Receipt FIRST
                    const receipt = await Receipt.create({
                        billNo,
                        issueDate: payment.createdAt,
                        name,
                        intent: "donation",
                        cause,
                        amount: donation,
                        payment: payment._id
                    });

                    // ✅ Generate PDF
                    const pdfPath = await generateReceipt({
                        templatePath: "template.pdf",
                        name: receipt.name,
                        mode: "Online",
                        cause,
                        amount: formattedAmount,
                        billNo,
                        date: paymentDate
                    });

                    // ✅ Send Email
                    await sendEmailFromServer(
                        email,
                        `Donation Received for ${subjectedTo}`,
                        donationReceivedEmail(name, donation, paymentId),
                        [
                            {
                                filename: `${billNo}.pdf`,
                                data: fs.createReadStream(pdfPath)
                            }
                        ]
                    );
                }
            } else {
                await saveDonation(req);
            }
            break;
        default:
            throw new Error('Not a recognized intent.')
    }
    return payment
}
