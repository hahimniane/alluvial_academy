const {createTransporter} = require('./transporter');

const _escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendInvoiceCreatedEmail = async ({
  email,
  displayName = 'Parent / Guardian',
  invoiceNumber = 'your invoice',
  amountDue = '',
  dueDate = '',
  accessCutoffDate = '',
  appUrl = 'https://alluwaleducationhub.org',
  payLinkUrl = '',
  attachments = [],
}) => {
  const transporter = createTransporter('billing');
  const safeName = _escapeHtml(displayName);
  const safeInvoiceNumber = _escapeHtml(invoiceNumber);
  const safeAmountDue = _escapeHtml(amountDue);
  const safeDueDate = _escapeHtml(dueDate);
  const safeAccessCutoffDate = _escapeHtml(accessCutoffDate);
  const safeAppUrl = _escapeHtml(appUrl);
  const safePayLinkUrl = _escapeHtml(payLinkUrl);

  const mailOptions = {
    from: 'Alluwal Education Hub Billing <billing@alluwaleducationhub.org>',
    to: email,
    subject: `New invoice from Alluwal Education Hub${invoiceNumber ? `: ${invoiceNumber}` : ''}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>New Invoice</title>
      </head>
      <body style="font-family: Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 0; color: #0f172a;">
        <div style="max-width: 600px; margin: 0 auto; background: #ffffff;">
          <div style="background: #0386FF; color: white; padding: 28px 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 26px;">New Invoice</h1>
            <p style="margin: 8px 0 0;">Alluwal Education Hub</p>
          </div>
          <div style="padding: 28px 24px;">
            <p>Assalamu Alaikum ${safeName},</p>
            <p>A new invoice has been created for your account.</p>
            <div style="background: #f0f9ff; border-left: 4px solid #0386FF; padding: 18px; margin: 22px 0;">
              <p style="margin: 0 0 8px;"><strong>Invoice:</strong> ${safeInvoiceNumber}</p>
              ${safeAmountDue ? `<p style="margin: 0 0 8px;"><strong>Amount due:</strong> ${safeAmountDue}</p>` : ''}
              ${safeDueDate ? `<p style="margin: 0 0 8px;"><strong>Due date:</strong> ${safeDueDate}</p>` : ''}
              ${safeAccessCutoffDate ? `<p style="margin: 0;"><strong>Access cutoff date:</strong> ${safeAccessCutoffDate}</p>` : ''}
            </div>
            ${safeAccessCutoffDate ? `
            <div style="background: #fff7ed; border: 1px solid #fed7aa; padding: 16px; margin: 22px 0; border-radius: 8px;">
              <p style="margin: 0; color: #9a3412;"><strong>Important:</strong> Please pay this invoice before ${safeAccessCutoffDate}. If it remains unpaid after that date, student platform access may be temporarily suspended until payment is completed.</p>
            </div>
            ` : ''}
            ${safePayLinkUrl ? `
            <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 26px auto;">
              <tr>
                <td style="border-radius: 8px; background: #0386FF;">
                  <a href="${safePayLinkUrl}" style="display: inline-block; padding: 15px 38px; font-size: 16px; font-weight: bold; color: #ffffff; text-decoration: none; border-radius: 8px;">Pay ${safeAmountDue || 'now'}</a>
                </td>
              </tr>
            </table>
            <p style="text-align: center; font-size: 13px; color: #64748b; margin: -10px 0 4px;">No account or sign-in needed — pay securely by card.</p>
            ` : ''}
            <h2 style="font-size: 18px; margin: 24px 0 12px;">How to pay</h2>
            ${safePayLinkUrl ? `<p><strong>From this email:</strong> tap <strong>Pay ${safeAmountDue || 'now'}</strong> above. It opens a secure Stripe checkout for the full balance — no sign-in required, and you can forward the link to whoever is paying. If the button doesn't work, use this address: <a href="${safePayLinkUrl}" style="color: #0386FF;">${safePayLinkUrl}</a></p>` : ''}
            <p><strong>Through the mobile app:</strong> Open the Alluwal app, sign in, go to <strong>Invoices</strong>, select ${safeInvoiceNumber}, then tap <strong>Pay Invoice</strong> or <strong>Continue to Secure Checkout</strong>. The app uses Stripe's secure Payment Sheet.</p>
            <p><strong>Through the website:</strong> Go to <a href="${safeAppUrl}" style="color: #0386FF;">${safeAppUrl}</a>, sign in, open your parent dashboard, choose <strong>Invoices</strong>, select ${safeInvoiceNumber}, then continue to secure checkout. On the website, the app opens Stripe Checkout in your browser.</p>
            <p>A PDF copy of the invoice is attached to this email for your records. You can also download the invoice PDF from the invoice detail screen in the app or website.</p>
            <p>If you have any questions, contact us at <a href="mailto:support@alluwaleducationhub.org" style="color: #0386FF;">support@alluwaleducationhub.org</a>.</p>
            <p>Best regards,<br>Alluwal Education Hub Team</p>
          </div>
          <div style="background: #f8fafc; padding: 18px 24px; text-align: center; color: #64748b; font-size: 13px;">
            <p style="margin: 0;">This is an automated billing notification.</p>
          </div>
        </div>
      </body>
      </html>
    `,
    attachments,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

const sendPaymentConfirmationEmail = async ({
  email,
  displayName = 'Parent / Guardian',
  invoiceNumber = 'your invoice',
  amountPaid = '',
  paymentDate = '',
  paymentMethod = '',
  appUrl = 'https://alluwaleducationhub.org',
  attachments = [],
}) => {
  const transporter = createTransporter('billing');
  const safeName = _escapeHtml(displayName);
  const safeInvoiceNumber = _escapeHtml(invoiceNumber);
  const safeAmountPaid = _escapeHtml(amountPaid);
  const safePaymentDate = _escapeHtml(paymentDate);
  const safePaymentMethod = _escapeHtml(paymentMethod);
  const safeAppUrl = _escapeHtml(appUrl);

  const mailOptions = {
    from: 'Alluwal Education Hub Billing <billing@alluwaleducationhub.org>',
    to: email,
    subject: `Payment received${invoiceNumber ? `: ${invoiceNumber}` : ''}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>Payment Received</title>
      </head>
      <body style="font-family: Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 0; color: #0f172a;">
        <div style="max-width: 600px; margin: 0 auto; background: #ffffff;">
          <div style="background: #059669; color: white; padding: 28px 24px; text-align: center;">
            <h1 style="margin: 0; font-size: 26px;">Payment Received</h1>
            <p style="margin: 8px 0 0;">Alluwal Education Hub</p>
          </div>
          <div style="padding: 28px 24px;">
            <p>Assalamu Alaikum ${safeName},</p>
            <p>Thank you. Your payment has been received successfully.</p>
            <div style="background: #ecfdf5; border-left: 4px solid #059669; padding: 18px; margin: 22px 0;">
              <p style="margin: 0 0 8px;"><strong>Invoice:</strong> ${safeInvoiceNumber}</p>
              ${safeAmountPaid ? `<p style="margin: 0 0 8px;"><strong>Amount paid:</strong> ${safeAmountPaid}</p>` : ''}
              ${safePaymentDate ? `<p style="margin: 0 0 8px;"><strong>Payment date:</strong> ${safePaymentDate}</p>` : ''}
              ${safePaymentMethod ? `<p style="margin: 0;"><strong>Payment method:</strong> ${safePaymentMethod}</p>` : ''}
            </div>
            <p>We appreciate you being with us and trusting Alluwal Education Hub with your family&apos;s learning journey.</p>
            <p>You can review this payment any time in your parent dashboard under <strong>Payments</strong> at <a href="${safeAppUrl}" style="color: #0386FF;">${safeAppUrl}</a>.</p>
            <p>If you have any questions, contact us at <a href="mailto:support@alluwaleducationhub.org" style="color: #0386FF;">support@alluwaleducationhub.org</a>.</p>
            <p>Best regards,<br>Alluwal Education Hub Team</p>
          </div>
          <div style="background: #f8fafc; padding: 18px 24px; text-align: center; color: #64748b; font-size: 13px;">
            <p style="margin: 0;">This is an automated payment confirmation.</p>
          </div>
        </div>
      </body>
      </html>
    `,
    attachments,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

const sendPasswordResetEmail = async (email, resetLink, displayName = '') => {
  const transporter = createTransporter();

  const mailOptions = {
    from: 'support@alluwaleducationhub.org',
    to: email,
    subject: 'Reset Your Alluwal Education Hub Password',
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Password Reset - Alluwal Education Hub</title>
      </head>
      <body style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #0386FF 0%, #0693e3 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
          <h1 style="color: white; margin: 0; font-size: 28px; font-weight: 700;">Alluwal Education Hub</h1>
          <p style="color: rgba(255,255,255,0.9); margin: 10px 0 0 0; font-size: 16px;">Password Reset Request</p>
        </div>
        
        <div style="background: #ffffff; padding: 40px; border-radius: 0 0 10px 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
          <h2 style="color: #2D3748; margin: 0 0 20px 0; font-size: 24px;">Hello${displayName ? ` ${displayName}` : ''},</h2>
          
          <p style="margin: 0 0 20px 0; font-size: 16px; color: #4A5568;">
            You requested to reset your password for your Alluwal Education Hub account. Click the secure link below to create a new password:
          </p>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetLink}" style="display: inline-block; background: #0386FF; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(3,134,255,0.3);">
              Reset Password
            </a>
          </div>
          
          <div style="background: #F7FAFC; padding: 20px; border-radius: 8px; margin: 30px 0;">
            <h3 style="color: #2D3748; margin: 0 0 10px 0; font-size: 18px;">Security Notice</h3>
            <ul style="margin: 0; padding-left: 20px; color: #4A5568;">
              <li>This link will expire in 1 hour for your security</li>
              <li>If you didn't request this reset, please ignore this email</li>
              <li>Your account will remain secure and unchanged</li>
            </ul>
          </div>
          
          <p style="margin: 20px 0; font-size: 14px; color: #718096;">
            If the button above doesn't work, copy and paste this link into your browser:
            <br><span style="word-break: break-all; color: #0386FF;">${resetLink}</span>
          </p>
          
          <div style="border-top: 1px solid #E2E8F0; padding-top: 20px; margin-top: 30px;">
            <p style="margin: 0; font-size: 14px; color: #718096;">
              Need help? Contact our support team at 
              <a href="mailto:support@alluwaleducationhub.org" style="color: #0386FF;">support@alluwaleducationhub.org</a>
            </p>
            <p style="margin: 10px 0 0 0; font-size: 14px; color: #718096;">
              Best regards,<br>
              <strong>The Alluwal Education Hub Team</strong>
            </p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  await transporter.sendMail(mailOptions);
  return {success: true, message: `Password reset email sent to ${email}`};
};

const sendWelcomeEmail = async (email, firstName, lastName, password, userType, kiosqueCode = null) => {
  const transporter = createTransporter();

  const mailOptions = {
    from: 'support@alluwaleducationhub.org',
    to: email,
    subject: 'Welcome to Alluwal Education Hub - Your Account Details',
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background-color: #0386FF; color: white; padding: 20px; text-align: center; }
          .content { padding: 20px; background-color: #f9f9f9; }
          .credentials { background-color: white; padding: 15px; border-left: 4px solid #0386FF; margin: 20px 0; }
          .footer { text-align: center; padding: 20px; color: #666; font-size: 12px; }
          .password { font-family: monospace; font-size: 16px; color: #e53e3e; font-weight: bold; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>Welcome to Alluwal Education Hub</h1>
          </div>
          <div class="content">
            <h2>Hello ${firstName} ${lastName},</h2>
            <p>Your account has been created successfully! You can now access the Alluwal Education Hub system with the credentials below.</p>
            
            <div class="credentials">
              <h3>Your Login Credentials:</h3>
              <p><strong>Email:</strong> ${email}</p>
              <p><strong>Temporary Password:</strong> <span class="password">${password}</span></p>
              <p><strong>Role:</strong> ${userType}</p>
              ${kiosqueCode ? `<p><strong>Family Code:</strong> <span style="font-family: monospace; font-size: 16px; color: #0386FF; font-weight: bold;">${kiosqueCode}</span></p>` : ''}
            </div>

            ${kiosqueCode ? `
            <div style="background-color: #ecfdf5; border: 1px solid #10b981; padding: 15px; margin: 15px 0; border-radius: 6px;">
              <h3 style="color: #065f46; margin-top: 0;">📋 Important: Save Your Family Code</h3>
              <p style="margin-bottom: 0;"><strong>${kiosqueCode}</strong> is your unique family code. Save this code for future enrollments of your children. You can use this code to link multiple students to your parent account.</p>
            </div>
            ` : ''}
            
            <p><strong>Important Security Notes:</strong></p>
            <ul>
              <li>Please change your password after your first login</li>
              <li>Keep your credentials secure and do not share them</li>
              <li>Contact the administrator if you have any issues accessing your account</li>
            </ul>
            
            <p>If you have any questions or need assistance, please contact the system administrator.</p>
            
            <p>Best regards,<br>Alluwal Education Hub Team</p>
          </div>
          <div class="footer">
            <p>This is an automated message. Please do not reply to this email.</p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

const sendStudentNotificationEmail = async (parentEmail, parentName, studentData, credentials) => {
  const transporter = createTransporter();

  const mailOptions = {
    from: 'Alluwal Education Hub <support@alluwaleducationhub.org>',
    to: parentEmail,
    subject: `🎓 Student Account Created for ${studentData.firstName} ${studentData.lastName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>Student Account Created</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 0; padding: 0; background-color: #f8fafc; }
          .container { max-width: 600px; margin: 0 auto; background-color: white; }
          .header { background: linear-gradient(135deg, #0386FF 0%, #0693e3 100%); color: white; padding: 30px 20px; text-align: center; }
          .header h1 { margin: 0; font-size: 28px; font-weight: bold; }
          .content { padding: 30px 20px; }
          .student-info-box { background-color: #f0f9ff; border-left: 4px solid #0386FF; padding: 20px; margin: 20px 0; border-radius: 0 8px 8px 0; }
          .credentials-box { background-color: #fef3c7; border: 2px solid #f59e0b; padding: 20px; margin: 20px 0; border-radius: 8px; }
          .credentials-box h3 { margin-top: 0; color: #92400e; }
          .important-note { background-color: #fee2e2; border: 1px solid #ef4444; padding: 15px; margin: 15px 0; border-radius: 6px; }
          .footer { background-color: #f8fafc; padding: 20px; text-align: center; color: #6b7280; font-size: 14px; }
          .student-code { font-family: monospace; font-size: 18px; color: #0386FF; font-weight: bold; }
          .password { font-family: monospace; font-size: 16px; color: #e53e3e; font-weight: bold; }
          .info-row { display: flex; justify-content: space-between; margin: 10px 0; padding: 5px 0; border-bottom: 1px solid #e5e7eb; }
          .info-label { font-weight: bold; color: #374151; }
          .info-value { color: #6b7280; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>🎓 Student Account Created</h1>
            <p>Your child has been successfully enrolled</p>
          </div>
          
          <div class="content">
            <h2>Dear ${parentName},</h2>
            <p>We're pleased to inform you that a student account has been successfully created for your child at Alluwal Education Hub.</p>
            
            <div class="student-info-box">
              <h3>📋 Student Information</h3>
              <div class="info-row">
                <span class="info-label">Name:</span>
                <span class="info-value">${studentData.firstName} ${studentData.lastName}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Student ID:</span>
                <span class="student-code">${studentData.studentCode}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Email:</span>
                <span class="info-value">${studentData.email || 'System generated alias'}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Phone:</span>
                <span class="info-value">${studentData.phoneNumber || 'Not provided'}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Student Type:</span>
                <span class="info-value">${studentData.isAdultStudent ? 'Adult Student' : 'Minor Student'}</span>
              </div>
            </div>
            
            ${!studentData.isAdultStudent ? `
            <div class="credentials-box">
              <h3>🔐 Student Login Credentials</h3>
              <p><strong>Email/Username:</strong> ${credentials.email}</p>
              <p><strong>Temporary Password:</strong> <span class="password">${credentials.tempPassword}</span></p>
              <p><strong>Student ID:</strong> <span class="student-code">${studentData.studentCode}</span></p>
            </div>
            ` : ''}
            
            <div class="important-note">
              <h3>⚠️ Important Notes:</h3>
              <ul>
                <li>Please keep the Student ID safe - it will be needed for future reference</li>
                ${!studentData.isAdultStudent ? '<li>The temporary password should be changed during the first login</li>' : ''}
                <li>If you have any questions, please contact the school administration</li>
                <li>You will receive additional information about class schedules and requirements separately</li>
              </ul>
            </div>
            
            <p>We look forward to working with you and ${studentData.firstName} throughout their educational journey at Alluwal Education Hub.</p>
            
            <p>Best regards,<br>
            Alluwal Education Hub Administration Team</p>
          </div>
          
          <div class="footer">
            <p>This is an automated notification. For questions, please contact the school office.</p>
            <p>Alluwal Education Hub - Excellence in Islamic Education</p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

const sendTaskAssignmentEmail = async (
  assigneeEmail,
  assigneeName,
  taskTitle,
  taskDescription,
  dueDate,
  assignedByName
) => {
  const transporter = createTransporter();

  const formattedDueDate = dueDate
    ? new Date(dueDate).toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : 'No due date';

  const mailOptions = {
    from: 'Alluwal Education Hub <support@alluwaleducationhub.org>',
    to: assigneeEmail,
    subject: `📋 New Task Assigned: ${taskTitle}`,
    html: `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8" />
      <title>New Task Assigned</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          background-color: #f4f6f9;
          margin: 0;
          padding: 0;
          color: #333333;
        }
        .container {
          max-width: 600px;
          margin: 0 auto;
          background-color: #ffffff;
          border-radius: 8px;
          overflow: hidden;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
        }
        .header {
          background-color: #0386ff;
          color: #ffffff;
          padding: 24px;
          text-align: center;
        }
        .header h1 {
          margin: 0;
          font-size: 24px;
          letter-spacing: 0.5px;
        }
        .content {
          padding: 24px;
        }
        .task-card {
          background-color: #f9fbff;
          border-left: 4px solid #0386ff;
          padding: 16px;
          margin: 16px 0;
          border-radius: 4px;
        }
        .task-title {
          font-size: 18px;
          font-weight: bold;
          color: #0386ff;
          margin-bottom: 8px;
        }
        .task-detail {
          margin: 4px 0;
        }
        .btn {
          display: inline-block;
          background-color: #0386ff;
          color: #ffffff !important;
          padding: 12px 24px;
          border-radius: 4px;
          text-decoration: none;
          margin-top: 16px;
          font-weight: bold;
        }
        .footer {
          text-align: center;
          font-size: 12px;
          color: #888888;
          padding: 16px;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>Alluwal Education Hub</h1>
        </div>
        <div class="content">
          <p>Hi ${_escapeHtml(assigneeName)},</p>
          <p>You have been assigned a new task by <strong>${_escapeHtml(assignedByName)}</strong>.</p>

          <div class="task-card">
            <div class="task-title">${_escapeHtml(taskTitle)}</div>
            <p class="task-detail"><strong>Description:</strong> ${
              _escapeHtml(taskDescription || 'No description provided.')
            }</p>
            <p class="task-detail"><strong>Due Date:</strong> ${formattedDueDate}</p>
          </div>

          <p>Please login to the Alluwal Education Hub portal to view more details and update your progress.</p>

          <a href="#" class="btn">Go to Tasks →</a>

          <p style="margin-top:24px;">Best regards,<br/>Alluwal Education Hub Team</p>
        </div>
        <div class="footer">
          This is an automated message. Please do not reply to this email.
        </div>
      </div>
    </body>
    </html>
    `,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

const sendTestEmail = async ({to, subject, message}) => {
  const transporter = createTransporter();
  const recipient = to || 'hassimiou.niane@maine.edu';
  const emailSubject = subject || 'Test Email from Alluwal Education Hub';
  const emailMessage = message || 'This is a test email from Alluwal Education Hub system.';

  const mailOptions = {
    from: 'support@alluwaleducationhub.org',
    to: recipient,
    subject: emailSubject,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background-color: #0386FF; color: white; padding: 20px; text-align: center; }
          .content { padding: 20px; background-color: #f9f9f9; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>🧪 Test Email from Alluwal Education Hub</h1>
          </div>
          <div class="content">
            <h2>Email Test Successful!</h2>
            <p>${emailMessage}</p>
            <hr>
            <p><strong>From:</strong> Alluwal Education Hub Debug System</p>
            <p><strong>Method:</strong> Firebase Cloud Function → Hostinger SMTP</p>
            <p><strong>Server:</strong> smtp.hostinger.com:465 (SSL)</p>
            <p><strong>Timestamp:</strong> ${new Date().toISOString()}</p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  await transporter.sendMail(mailOptions);
  return {
    success: true,
    message: 'Test email sent successfully',
    recipient,
    timestamp: new Date().toISOString(),
  };
};

const sendDailyShiftGenerationReport = async ({
  totalTemplates,
  totalShiftsCreated,
  totalSkipped,
  teachersAffected,
  runDate,
}) => {
  const transporter = createTransporter();

  const teachersList = teachersAffected.length > 0
    ? teachersAffected.map((t) => `<li>${t.name} - ${t.shiftsCreated} shift(s) generated</li>`).join('')
    : '<li>No shifts generated for any teacher</li>';

  const mailOptions = {
    from: 'Alluwal Education Hub <support@alluwaleducationhub.org>',
    to: 'support@alluwaleducationhub.org',
    subject: `📅 Daily Shift Generation Report - ${runDate}`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>Daily Shift Generation Report</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 0; padding: 0; background-color: #f8fafc; }
          .container { max-width: 600px; margin: 0 auto; background-color: white; }
          .header { background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: white; padding: 30px 20px; text-align: center; }
          .header h1 { margin: 0; font-size: 24px; font-weight: bold; }
          .content { padding: 30px 20px; }
          .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin: 20px 0; }
          .stat-box { background-color: #f0fdf4; border: 1px solid #86efac; padding: 15px; border-radius: 8px; text-align: center; }
          .stat-number { font-size: 28px; font-weight: bold; color: #059669; }
          .stat-label { font-size: 12px; color: #6b7280; text-transform: uppercase; }
          .teachers-section { background-color: #f9fafb; padding: 20px; margin: 20px 0; border-radius: 8px; }
          .teachers-section h3 { margin-top: 0; color: #374151; }
          .teachers-section ul { margin: 0; padding-left: 20px; }
          .teachers-section li { padding: 5px 0; color: #4b5563; }
          .footer { background-color: #f8fafc; padding: 20px; text-align: center; color: #6b7280; font-size: 14px; }
          .success-badge { display: inline-block; background-color: #10b981; color: white; padding: 4px 12px; border-radius: 20px; font-size: 14px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>📅 Daily Shift Generation Report</h1>
            <p style="margin: 10px 0 0 0; opacity: 0.9;">${runDate}</p>
          </div>
          
          <div class="content">
            <p style="text-align: center;">
              <span class="success-badge">✓ Completed Successfully</span>
            </p>
            
            <div style="text-align: center; margin: 30px 0;">
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 15px; background-color: #f0fdf4; border: 1px solid #86efac; border-radius: 8px; text-align: center;">
                    <div style="font-size: 28px; font-weight: bold; color: #059669;">${totalTemplates}</div>
                    <div style="font-size: 12px; color: #6b7280; text-transform: uppercase;">Active Templates</div>
                  </td>
                  <td style="padding: 15px; background-color: #eff6ff; border: 1px solid #93c5fd; border-radius: 8px; text-align: center;">
                    <div style="font-size: 28px; font-weight: bold; color: #2563eb;">${totalShiftsCreated}</div>
                    <div style="font-size: 12px; color: #6b7280; text-transform: uppercase;">Shifts Created</div>
                  </td>
                  <td style="padding: 15px; background-color: #fef3c7; border: 1px solid #fcd34d; border-radius: 8px; text-align: center;">
                    <div style="font-size: 28px; font-weight: bold; color: #d97706;">${totalSkipped}</div>
                    <div style="font-size: 12px; color: #6b7280; text-transform: uppercase;">Skipped</div>
                  </td>
                </tr>
              </table>
            </div>
            
            <div class="teachers-section">
              <h3>👨‍🏫 Teachers with New Shifts Generated:</h3>
              <ul>
                ${teachersList}
              </ul>
            </div>
            
            <p style="color: #6b7280; font-size: 14px; margin-top: 20px;">
              The daily shift generation runs automatically at midnight UTC to ensure all recurring shifts are scheduled for the upcoming days based on active templates.
            </p>
          </div>
          
          <div class="footer">
            <p>This is an automated report from the Alluwal Education Hub scheduling system.</p>
            <p>Alluwal Education Hub - Excellence in Islamic Education</p>
          </div>
        </div>
      </body>
      </html>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    return true;
  } catch (error) {
    console.error('[email] Failed to send daily shift generation report:', error);
    return false;
  }
};

const sendCircleInviteEmail = async (email, circleName, isExistingUser = false, inviterName = '') => {
  const transporter = createTransporter();

  const invitedByLine = inviterName
    ? `<strong>${inviterName}</strong> has invited you to join the savings circle <strong>${circleName}</strong> on Alluwal.`
    : `You have been invited to join the savings circle <strong>${circleName}</strong> on Alluwal.`;

  const userActionSection = isExistingUser
    ? `
      <div style="text-align: center; margin: 30px 0;">
        <a href="https://alluwaleducationhub.org" style="background-color: #0F766E; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Open Alluwal</a>
      </div>
      <p style="font-size: 14px; color: #64748B;">Log in to your account and go to the "Savings" section to view and accept your invitation. You can also access it via the Alluwal mobile app.</p>
    `
    : `
      <p style="font-size: 15px; color: #0F172A; text-align: center; font-weight: bold; margin-top: 30px;">To join, download the Alluwal app:</p>
      <div style="text-align: center; margin: 20px 0;">
        <a href="https://apps.apple.com/us/app/alluwal-education/id6754095805" style="display: inline-block; margin-right: 10px;">
          <img src="https://upload.wikimedia.org/wikipedia/commons/3/3c/Download_on_the_App_Store_Badge.svg" alt="Download on the App Store" height="40">
        </a>
        <a href="https://play.google.com/store/apps/details?id=org.alluvaleducationhub.academy" style="display: inline-block;">
          <img src="https://upload.wikimedia.org/wikipedia/commons/7/78/Google_Play_Store_badge_EN.svg" alt="Get it on Google Play" height="40">
        </a>
      </div>
      <p style="font-size: 14px; color: #64748B; text-align: center;">After downloading, sign up and navigate to the "Savings" section to accept your invitation.</p>
    `;

  const subjectPrefix = inviterName ? `${inviterName} invited you` : "You're invited";

  const mailOptions = {
    from: 'Alluwal Education Hub <support@alluwaleducationhub.org>',
    to: email,
    subject: `${subjectPrefix} to join ${circleName}`,
    html: `
      <!DOCTYPE html>
      <html>
      <body style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background-color: #0F766E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0; font-size: 24px;">Savings Circle Invitation</h1>
        </div>
        <div style="padding: 20px; background-color: #f9f9f9; border-radius: 0 0 8px 8px; border: 1px solid #e5e7eb; border-top: none;">
          <h2 style="color: #0F172A; margin-top: 0;">Assalamu Alaikum,</h2>
          <p>${invitedByLine}</p>
          <p>A savings circle (tontine) is a trusted way to save together with your community. Each member contributes a fixed amount every cycle, and one member receives the entire pooled amount. It rotates until everyone has received exactly once. No interest, no fees.</p>
          
          ${userActionSection}
          
          <p style="margin-top: 30px; font-size: 14px; color: #64748B;">If you didn't expect this invitation, you can safely ignore this email or contact us at support@alluwaleducationhub.org.</p>
          <p style="margin-bottom: 0;">Best regards,<br>Alluwal Team</p>
        </div>
      </body>
      </html>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    return true;
  } catch (error) {
    console.error('[email] Failed to send circle invite email:', error);
    return false;
  }
};

module.exports = {
  sendInvoiceCreatedEmail,
  sendPaymentConfirmationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
  sendStudentNotificationEmail,
  sendTaskAssignmentEmail,
  sendTestEmail,
  sendDailyShiftGenerationReport,
  sendCircleInviteEmail,
};
