import { Member } from "../models/Member.js"

import catchAsync from "../errors/async.js"
import jwt from "jsonwebtoken"

export const isAuthorized = catchAsync(async (req, _res, next) => {
    const { authorization } = req.headers
    const bearer = authorization.split(' ')
    if (bearer.length != 2) throw new Error('Authorization failed.')
    const { _id } = jwt.verify(bearer[1], process.env.TOKEN_SECRET)
    const member = await Member.findById(_id)
    if (!member) throw new Error('You are not authorized.')
    req.authenticatedMember = member
    next()
})

export const isMemberOwnerOrAdmin = catchAsync(async (req, res, next) => {
    const member = req.authenticatedMember
    if (!member) {
        return res.status(401).json({ success: false, message: 'Authorization failed.' })
    }

    const isOwner = member._id.toString() === req.params.id
    const hasAdminRole = member.designation === 'Admin'
    if (!isOwner && !hasAdminRole) {
        return res.status(403).json({ success: false, message: 'You are not authorized to update this member.' })
    }

    if (!hasAdminRole && req.body?.update) {
        const allowedFields = new Set(['firstname', 'lastname', 'dob', 'phone', 'address', 'sex', 'bloodGroup'])
        const hasForbiddenField = Object.keys(req.body.update).some(field => !allowedFields.has(field))
        if (hasForbiddenField) {
            return res.status(403).json({ success: false, message: 'You are not authorized to update these member details.' })
        }
    }

    next()
})

export const isAdmin = catchAsync(async (req, _res, next) => {
    const { _id } = jwt.verify(req.headers.authorization.split(' ')[1], process.env.TOKEN_SECRET)
    const { designation } = await Member.findById(_id)
    if (designation !== 'Admin') throw new Error('You are not an admin.')
    next()
})