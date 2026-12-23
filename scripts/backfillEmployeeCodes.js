require("dotenv").config();

const sequelize = require("../config/db");
const Staff = require("../models/Staff");

const buildEmployeeCode = (id) => `EMP-${String(id).padStart(6, "0")}`;

async function backfillEmployeeCodes() {
    await sequelize.authenticate();

    const transaction = await sequelize.transaction();

    try {
        const staffRecords = await Staff.findAll({
            where: { employee_code: null },
            attributes: ["id", "employee_code"],
            order: [["id", "ASC"]],
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        let updated = 0;

        for (const staff of staffRecords) {
            const employeeCode = buildEmployeeCode(staff.id);
            const existing = await Staff.findOne({
                where: { employee_code: employeeCode },
                attributes: ["id"],
                transaction
            });

            if (existing && String(existing.id) !== String(staff.id)) {
                throw new Error(
                    `Employee code collision: ${employeeCode} is already assigned to staff ID ${existing.id}.`
                );
            }

            await staff.update({ employee_code: employeeCode }, { transaction });
            updated += 1;
        }

        await transaction.commit();
        console.log(`Employee code backfill complete. Updated ${updated} staff record(s).`);
    } catch (error) {
        await transaction.rollback();
        throw error;
    } finally {
        await sequelize.close();
    }
}

backfillEmployeeCodes().catch((error) => {
    console.error("Employee code backfill failed:", error.message);
    process.exitCode = 1;
});
