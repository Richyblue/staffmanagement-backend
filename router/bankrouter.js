const express=require("express");
const router=express.Router();
const StaffBank=require("../controller/BankController");
const authMiddleware=require("../middleware/authMiddleware");
const requireAdmin=require("../middleware/requireAdmin");

router.post('/bank/:staffId',authMiddleware, requireAdmin, StaffBank.createBank);
router.put('/bank/:id', authMiddleware, requireAdmin, StaffBank.updateBank);
router.get('/bank/:staffId', authMiddleware, requireAdmin, StaffBank.getBankStaffId);
router.get('/bank', authMiddleware, requireAdmin, StaffBank.getBank);
router.delete('/bank/:id', authMiddleware, requireAdmin, StaffBank.deleteBank);

module.exports=router;
