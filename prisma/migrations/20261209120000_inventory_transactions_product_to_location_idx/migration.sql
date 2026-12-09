-- CreateIndex
CREATE INDEX "Inventory_Transactions_Product_ID_To_Location_idx" ON "Inventory_Transactions"("Product_ID", "To_Location");
