from email.message import EmailMessage
import aiosmtplib
from dotenv import load_dotenv

load_dotenv()
import os
 
async def send_email(
        to_email: str,
        subject: str,
        plain_text: str, 
        html_content: str | None = None
) -> None:
    message = EmailMessage()
    message["To"] = to_email
    message["From"] = os.getenv("MAIL_FROM")
    message["Subject"] = subject
    message.set_content(plain_text)

    if html_content:
        message.add_alternative(html_content, subtype = "html")

    await aiosmtplib.send(
        message,
        hostname=os.getenv("MAIL_SERVER"),
        port=int(os.getenv("MAIL_PORT")),
        username=os.getenv("MAIL_USERNAME"),    
        password=os.getenv("MAIL_PASSWORD"),
        start_tls=True
    )

async def send_password_reset_email(
        to_email: str,
        username: str,
        token: str
) -> None:
    reset_url = f"{os.getenv("FRONTEND_URL")}/reset-password?token={token}"

    plain_text = f"""Hi {username},

    You requested to reset your password. Click the link below to set a new password:

    {reset_url}

    This link will expire in 1 hour.

    If you didn't request this, you can safely ignore this email.

    Best regards,
    The Postly Team
    """

    await send_email(
        to_email=to_email,
        subject="Reset Your Password - FastAPI Blog",
        plain_text=plain_text
    )