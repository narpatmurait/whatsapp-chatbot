const AuthLogModel = require('../models/authLogModel');
const PasswordResetModel = require('../models/passwordResetModel');
const SettingsModel = require('../models/settingsModel');
const UserModel = require('../models/userModel');
const EmailService = require('../services/emailService');
const {
  generateResetCode,
  getPermissionsForRole,
  hashPassword,
  signToken,
  validatePasswordStrength,
  verifyPassword
} = require('../services/adminAuthService');

function formatUserResponse(user) {
  return {
    id: user.id,
    fullName: user.full_name,
    firmName: user.firm_name,
    email: user.email,
    role: user.role,
    status: user.status,
    lastLoginAt: user.last_login_at || null,
    createdAt: user.created_at || null,
    permissions: getPermissionsForRole(user.role)
  };
}

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;
}

const AuthController = {
  async status(_req, res, next) {
    try {
      const adminCount = await UserModel.countAdmins();
      return res.json({
        success: true,
        data: {
          singleAdminMode: true,
          adminExists: adminCount > 0,
          registrationOpen: adminCount === 0
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async register(req, res, next) {
    try {
      const adminCount = await UserModel.countAdmins();
      if (adminCount > 0) {
        return res.status(403).json({
          success: false,
          message:
            'Public registration is disabled. This workspace enforces a single Administrator; sign in or ask the Administrator to provision an Executive account.'
        });
      }

      const { full_name, firm_name, email, password } = req.body;
      const strengthError = validatePasswordStrength(password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }

      const existing = await UserModel.findByEmail(email);
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'An account with this work email already exists.'
        });
      }

      const password_hash = hashPassword(password);
      const user = await UserModel.create({
        full_name: String(full_name).trim(),
        firm_name: firm_name ? String(firm_name).trim() : 'ABC Consultants',
        email: String(email).trim(),
        password_hash,
        role: 'Admin'
      });

      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: user.email,
        user_id: user.id,
        action: 'ADMIN_BOOTSTRAP_REGISTER',
        status: 'success',
        ip_address: getClientIp(req),
        details: 'Initialized sole workspace Admin account'
      }).catch(() => {});

      const token = signToken({ id: user.id, email: user.email, role: user.role });
      return res.status(201).json({
        success: true,
        data: {
          token,
          user: formatUserResponse(user)
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async createStaffUser(req, res, next) {
    try {
      const { full_name, firm_name, email, password, role } = req.body;
      if (role && role !== 'Executive') {
        return res.status(400).json({
          success: false,
          message: 'Single-Admin policy: only Executive staff accounts can be added.'
        });
      }

      const strengthError = validatePasswordStrength(password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }

      const existing = await UserModel.findByEmail(email);
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'An account with this work email already exists.'
        });
      }

      const user = await UserModel.create({
        full_name: String(full_name).trim(),
        firm_name: firm_name ? String(firm_name).trim() : req.user.firm_name || 'ABC Consultants',
        email: String(email).trim(),
        password_hash: hashPassword(password),
        role: 'Executive'
      });

      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: req.user.email,
        user_id: req.user.id,
        action: 'RBAC_STAFF_CREATE',
        status: 'success',
        ip_address: getClientIp(req),
        details: `Created Executive account ${user.email}`
      }).catch(() => {});

      return res.status(201).json({
        success: true,
        data: formatUserResponse(user)
      });
    } catch (err) {
      return next(err);
    }
  },

  async login(req, res, next) {
    try {
      const { email, password } = req.body;
      const trimmedEmail = String(email).trim();
      const user = await UserModel.findByEmail(trimmedEmail);

      if (!user || !verifyPassword(password, user.password_hash)) {
        await AuthLogModel.create({
          actor_type: 'admin',
          actor_identifier: trimmedEmail,
          user_id: user?.id || null,
          action: 'ADMIN_LOGIN',
          status: 'failed',
          ip_address: getClientIp(req),
          details: 'Invalid email or password'
        }).catch(() => {});

        return res.status(401).json({
          success: false,
          message: 'Invalid email or password.'
        });
      }

      if (user.status !== 'Active') {
        await AuthLogModel.create({
          actor_type: 'admin',
          actor_identifier: trimmedEmail,
          user_id: user.id,
          action: 'ADMIN_LOGIN',
          status: 'blocked',
          ip_address: getClientIp(req),
          details: 'Account inactive'
        }).catch(() => {});

        return res.status(403).json({
          success: false,
          message: 'Your account is currently inactive.'
        });
      }

      await UserModel.touchLastLogin(user.id);
      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: user.email,
        user_id: user.id,
        action: 'ADMIN_LOGIN',
        status: 'success',
        ip_address: getClientIp(req),
        details: `${user.role} signed in`
      }).catch(() => {});

      const token = signToken({ id: user.id, email: user.email, role: user.role });

      return res.json({
        success: true,
        data: {
          token,
          user: formatUserResponse(user)
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async me(req, res) {
    return res.json({
      success: true,
      data: {
        user: formatUserResponse(req.user)
      }
    });
  },

  async forgotPassword(req, res, next) {
    try {
      const trimmedEmail = String(req.body.email || '').trim().toLowerCase();
      const user = await UserModel.findByEmail(trimmedEmail);

      if (!user || user.status !== 'Active') {
        await AuthLogModel.create({
          actor_type: 'admin',
          actor_identifier: trimmedEmail,
          user_id: user?.id || null,
          action: 'PASSWORD_RESET_REQUEST',
          status: 'failed',
          ip_address: getClientIp(req),
          details: user ? 'Inactive account reset blocked' : 'Unknown email reset request'
        }).catch(() => {});

        // Uniform response prevents email enumeration
        return res.json({
          success: true,
          message:
            'If an active account matches that work email, a 6-digit reset code has been issued (15-minute expiry).',
          data: {
            email: trimmedEmail,
            expiresInMinutes: 15
          }
        });
      }

      const resetCode = generateResetCode();
      await PasswordResetModel.create({
        user_id: user.id,
        email: user.email,
        reset_token: resetCode,
        expiryMinutes: 15
      });

      let emailSent = false;
      if (EmailService.isConfigured()) {
        try {
          const mailRes = await EmailService.sendPasswordResetCode({
            to: user.email,
            fullName: user.full_name,
            resetCode,
            expiryMinutes: 15
          });
          emailSent = Boolean(mailRes?.sent);
        } catch (mailErr) {
          console.error('[EmailService] Failed to send reset code:', mailErr.message);
        }
      }

      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: user.email,
        user_id: user.id,
        action: 'PASSWORD_RESET_REQUEST',
        status: 'success',
        ip_address: getClientIp(req),
        details: emailSent
          ? 'Password reset code generated and emailed (15 min expiry)'
          : 'Password reset code generated (15 min expiry; SMTP not configured or delivery failed)'
      }).catch(() => {});

      return res.json({
        success: true,
        message:
          'If an active account matches that work email, a 6-digit reset code has been issued (15-minute expiry).',
        data: {
          email: user.email,
          expiresInMinutes: 15
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async resetPassword(req, res, next) {
    try {
      const { email, reset_code, new_password } = req.body;
      const trimmedEmail = String(email || '').trim().toLowerCase();

      const strengthError = validatePasswordStrength(new_password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }

      const resetRecord = await PasswordResetModel.findValid(trimmedEmail, String(reset_code).trim());
      if (!resetRecord) {
        await AuthLogModel.create({
          actor_type: 'admin',
          actor_identifier: trimmedEmail,
          action: 'PASSWORD_RESET_CONFIRM',
          status: 'failed',
          ip_address: getClientIp(req),
          details: 'Invalid, expired, or locked reset code'
        }).catch(() => {});

        return res.status(400).json({
          success: false,
          message: 'Invalid or expired reset code.'
        });
      }

      const passwordHash = hashPassword(new_password);
      await UserModel.updatePassword(resetRecord.user_id, passwordHash);
      await PasswordResetModel.markUsed(resetRecord.id);

      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: trimmedEmail,
        user_id: resetRecord.user_id,
        action: 'PASSWORD_RESET_CONFIRM',
        status: 'success',
        ip_address: getClientIp(req),
        details: 'Password reset completed'
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'Password updated successfully. You can now sign in.'
      });
    } catch (err) {
      return next(err);
    }
  },

  async updateProfile(req, res, next) {
    try {
      const fullName = String(req.body.full_name || '').trim();
      const firmName = String(req.body.firm_name || '').trim();
      if (fullName.length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Full name must be at least 2 characters.'
        });
      }
      const updated = await UserModel.updateProfile(req.user.id, {
        full_name: fullName,
        firm_name: firmName || req.user.firm_name
      });
      return res.json({
        success: true,
        data: { user: formatUserResponse(updated) }
      });
    } catch (err) {
      return next(err);
    }
  },

  async changePassword(req, res, next) {
    try {
      const { current_password, new_password } = req.body;
      const strengthError = validatePasswordStrength(new_password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }

      const fullUser = await UserModel.findByIdWithPassword(req.user.id);
      if (!fullUser || !verifyPassword(current_password, fullUser.password_hash)) {
        return res.status(400).json({
          success: false,
          message: 'Current password is incorrect.'
        });
      }

      await UserModel.updatePassword(req.user.id, hashPassword(new_password));
      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: req.user.email,
        user_id: req.user.id,
        action: 'PASSWORD_CHANGE',
        status: 'success',
        ip_address: getClientIp(req),
        details: 'Changed account password'
      }).catch(() => {});

      return res.json({ success: true, message: 'Password updated successfully.' });
    } catch (err) {
      return next(err);
    }
  },

  async listUsers(_req, res, next) {
    try {
      const users = await UserModel.findAll();
      return res.json({
        success: true,
        count: users.length,
        data: users.map(formatUserResponse)
      });
    } catch (err) {
      return next(err);
    }
  },

  async updateUserRoleAndStatus(req, res, next) {
    try {
      const targetId = Number(req.params.id);
      const { role, status } = req.body;

      if (role && !['Admin', 'Executive'].includes(role)) {
        return res.status(400).json({ success: false, message: 'Role must be Admin or Executive.' });
      }
      if (status && !['Active', 'Inactive'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Status must be Active or Inactive.' });
      }

      const targetUser = await UserModel.findById(targetId);
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }

      // Single-Admin invariant: cannot demote/deactivate the Admin or promote a second Admin
      if (targetUser.role === 'Admin') {
        if (role && role !== 'Admin') {
          return res.status(400).json({
            success: false,
            message: 'The sole workspace Admin cannot be downgraded to Executive.'
          });
        }
        if (status === 'Inactive') {
          return res.status(400).json({
            success: false,
            message: 'The sole workspace Admin account cannot be deactivated.'
          });
        }
      } else if (role === 'Admin') {
        const adminCount = await UserModel.countAdmins();
        if (adminCount >= 1) {
          return res.status(400).json({
            success: false,
            message: 'Single-Admin policy: only one Admin account is permitted in this workspace.'
          });
        }
      }

      const updated = await UserModel.updateRoleAndStatus(targetId, { role, status });

      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: req.user.email,
        user_id: req.user.id,
        action: 'RBAC_USER_UPDATE',
        status: 'success',
        ip_address: getClientIp(req),
        details: `Updated user ${updated.email} -> role=${updated.role}, status=${updated.status}`
      }).catch(() => {});

      return res.json({
        success: true,
        data: formatUserResponse(updated)
      });
    } catch (err) {
      return next(err);
    }
  },

  async listAuthLogs(req, res, next) {
    try {
      const logs = await AuthLogModel.findAll({
        actor_type: req.query.actor_type,
        status: req.query.status,
        limit: req.query.limit
      });
      return res.json({
        success: true,
        count: logs.length,
        data: logs
      });
    } catch (err) {
      return next(err);
    }
  },

  async getSettings(_req, res, next) {
    try {
      const all = await SettingsModel.getAll();
      return res.json({
        success: true,
        data: {
          wa_mobile_verify: Boolean(all.wa_mobile_verify),
          wa_require_otp: Boolean(all.wa_require_otp),
          wa_active_only: Boolean(all.wa_active_only),
          role_matrix_json: all.role_matrix_json || null
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async updateSettings(req, res, next) {
    try {
      const updates = {};
      if (req.body.wa_mobile_verify !== undefined) {
        updates.wa_mobile_verify = Boolean(req.body.wa_mobile_verify);
      }
      if (req.body.wa_require_otp !== undefined) {
        updates.wa_require_otp = Boolean(req.body.wa_require_otp);
      }
      if (req.body.wa_active_only !== undefined) {
        updates.wa_active_only = Boolean(req.body.wa_active_only);
      }
      if (req.body.role_matrix_json !== undefined) {
        updates.role_matrix_json = Array.isArray(req.body.role_matrix_json)
          ? req.body.role_matrix_json
          : null;
      }

      const saved = await SettingsModel.upsertMany(updates, req.user.id);
      await AuthLogModel.create({
        actor_type: 'admin',
        actor_identifier: req.user.email,
        user_id: req.user.id,
        action: 'SETTINGS_UPDATE',
        status: 'success',
        ip_address: getClientIp(req),
        details: `Updated keys: ${Object.keys(updates).join(', ')}`
      }).catch(() => {});

      return res.json({
        success: true,
        data: {
          wa_mobile_verify: Boolean(saved.wa_mobile_verify),
          wa_require_otp: Boolean(saved.wa_require_otp),
          wa_active_only: Boolean(saved.wa_active_only),
          role_matrix_json: saved.role_matrix_json || null
        }
      });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = AuthController;
