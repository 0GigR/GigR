from pydantic import BaseModel, ConfigDict
from uuid import UUID
from datetime import datetime
from typing import Optional

class NotificationBase(BaseModel):
    title: str
    message: str
    link: Optional[str] = None
    type: str = "system"

class NotificationCreate(NotificationBase):
    user_id: UUID

class NotificationOut(NotificationBase):
    id: UUID
    is_read: bool
    created_at: datetime
    tag: Optional[str] = None
    image_url: Optional[str] = None
    event_key: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class NotificationActionRequest(BaseModel):
    action_id: str
    idempotency_key: Optional[str] = None
    job_id: Optional[UUID] = None
    provider_id: Optional[UUID] = None
    application_id: Optional[UUID] = None
    applicant_id: Optional[UUID] = None
    notification_id: Optional[UUID] = None
    reply_text: Optional[str] = None
