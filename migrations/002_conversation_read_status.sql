-- Conversation inbox: local read state and Instagram read receipts.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS read_at BIGINT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS delivered_at BIGINT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS seen_at BIGINT;
CREATE INDEX IF NOT EXISTS ix_messages_lead_created ON public.messages(lead_id, created_at, id);
CREATE INDEX IF NOT EXISTS ix_messages_unread ON public.messages(account_id, lead_id, read_at)
  WHERE direction = 'in' AND read_at IS NULL;

-- Messenger Send API uses the linked Facebook Page and its access token.
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS page_id TEXT;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS page_token_enc TEXT;
