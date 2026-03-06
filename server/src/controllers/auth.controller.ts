import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { User } from '../models/User';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { registerSchema, loginSchema, forgotPasswordSchema, verifyOtpSchema, resetPasswordSchema } from '../validators/auth.validator';
import { sendOtpEmail } from '../utils/email';

const REFRESH_TOKEN_COOKIE = 'refreshToken';
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const otpStore = new Map<string, { code: string; expiresAt: number }>();

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export async function register(req: Request, res: Response): Promise<void> {
  const result = registerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const { username, email, password, displayName } = result.data;

  try {
    const existingEmail = await User.findOne({ email });
    if (existingEmail) {
      res.status(409).json({ error: 'This email is already in use' });
      return;
    }

    const existingUsername = await User.findOne({ username });
    if (existingUsername) {
      res.status(409).json({ error: 'This username is already taken' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ username, email, passwordHash, displayName });

    const payload = { userId: user._id.toString(), email: user.email };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    const userObj = user.toObject ? user.toObject() : user;
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, cookieOptions);
    res.status(201).json({ accessToken, user: userObj });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed, please try again' });
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const { email, password } = result.data;

  try {
    const user = await User.findOne({ email });
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    await User.findByIdAndUpdate(user._id, { status: 'online' });

    const payload = { userId: user._id.toString(), email: user.email };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    const userObj = user.toObject ? user.toObject() : user;
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user: userObj });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed, please try again' });
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  const userId = req.user?.userId;
  if (userId) {
    await User.findByIdAndUpdate(userId, { status: 'offline' }).catch(() => null);
  }
  res.clearCookie(REFRESH_TOKEN_COOKIE);
  res.json({ message: 'Logged out successfully' });
}

export async function refreshToken(req: Request, res: Response): Promise<void> {
  const token = req.cookies[REFRESH_TOKEN_COOKIE];
  if (!token) {
    res.status(401).json({ error: 'No refresh token provided' });
    return;
  }

  try {
    const payload = verifyRefreshToken(token);
    const user = await User.findById(payload.userId);
    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }

    const newPayload = { userId: user._id.toString(), email: user.email };
    const accessToken = signAccessToken(newPayload);
    const newRefreshToken = signRefreshToken(newPayload);

    res.cookie(REFRESH_TOKEN_COOKIE, newRefreshToken, cookieOptions);
    res.json({ accessToken });
  } catch {
    res.clearCookie(REFRESH_TOKEN_COOKIE);
    res.status(401).json({ error: 'Invalid refresh token' });
  }
}

export async function getMe(req: Request, res: Response): Promise<void> {
  try {
    const user = await User.findById(req.user?.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const userObj = user.toObject ? user.toObject() : user;
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.json({ user: userObj });
  } catch (error) {
    console.error('GetMe error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

function generateOtp(): string {
  return crypto.randomInt(100000, 999999).toString();
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const result = forgotPasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email } = result.data;
  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      res.status(404).json({ error: 'No account found with this email' });
      return;
    }
    const code = generateOtp();
    otpStore.set(email.toLowerCase(), { code, expiresAt: Date.now() + OTP_EXPIRY_MS });
    await sendOtpEmail(email, code);
    res.json({ message: 'Verification code sent to your email' });
  } catch (error) {
    console.error('ForgotPassword error:', error);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
}

export async function verifyOtp(req: Request, res: Response): Promise<void> {
  const result = verifyOtpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email, code } = result.data;
  const key = email.toLowerCase();
  const stored = otpStore.get(key);
  if (!stored) {
    res.status(400).json({ error: 'Invalid or expired code. Please request a new code.' });
    return;
  }
  if (Date.now() > stored.expiresAt) {
    otpStore.delete(key);
    res.status(400).json({ error: 'Code expired. Please request a new code.' });
    return;
  }
  if (stored.code !== code) {
    res.status(400).json({ error: 'Invalid code' });
    return;
  }
  res.json({ verified: true });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  const result = resetPasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email, code, newPassword } = result.data;
  const key = email.toLowerCase();
  const stored = otpStore.get(key);
  if (!stored || stored.code !== code || Date.now() > stored.expiresAt) {
    otpStore.delete(key);
    res.status(400).json({ error: 'Invalid or expired code. Please start again.' });
    return;
  }
  try {
    const user = await User.findOne({ email: key });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    user.passwordHash = await bcrypt.hash(newPassword, 12);
    await user.save();
    otpStore.delete(key);
    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('ResetPassword error:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
}
