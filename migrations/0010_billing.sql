-- Stripe: who pays for a workspace, and which subscription.
ALTER TABLE workspaces ADD COLUMN stripe_customer TEXT;
ALTER TABLE workspaces ADD COLUMN stripe_sub TEXT;
