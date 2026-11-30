-- CreateTable
CREATE TABLE "design_templates" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "design_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "design_templates_user_id_created_at_idx" ON "design_templates"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "design_templates" ADD CONSTRAINT "design_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
