import { Router } from "express"
import { body, header } from "express-validator"
import { deleteMemberHandler, fetchMemberHandler, updateMemberHandler, updateMemberImageHandler } from "../controllers/member.controller.js"
import { isAdmin, isAuthorized, isMemberOwnerOrAdmin } from "../middlewares/authorization.js"
import { formMediaUploader } from "../utility/cloudinary.js"

export const memberRouter = Router()

memberRouter.get('/:id',
    fetchMemberHandler
)

memberRouter.put('/:id',
    header('authorization').exists(),
    body('update').exists(),
    isAuthorized,
    isMemberOwnerOrAdmin,
    formMediaUploader.single('image'),
    updateMemberHandler
)

memberRouter.put('/:id/image',
    header('authorization').exists(),
    isAuthorized,
    isMemberOwnerOrAdmin,
    formMediaUploader.single('image'),
    updateMemberImageHandler
)

memberRouter.delete('/:id',
    header('authorization').exists(),
    isAuthorized,
    isAdmin,
    deleteMemberHandler
)