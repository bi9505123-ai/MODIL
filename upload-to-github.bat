@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   رفع المشروع إلى مستودع GitHub: bi9505123-ai/MODIL
echo ============================================
echo.
echo الخطوة 1: تسجيل الدخول إلى GitHub (إذا لم تكن مسجلاً)
call gh auth status >nul 2>&1
if errorlevel 1 call gh auth login --web --git-protocol https
if errorlevel 1 goto :err
echo.
echo الخطوة 2: ربط المستودع ورفع الملفات
git remote get-url origin >nul 2>&1
if errorlevel 1 git remote add origin https://github.com/bi9505123-ai/MODIL.git
git branch -M main
git push -u origin main
if errorlevel 1 goto :err
echo.
echo ✅ تم الرفع بنجاح! الموقع: https://bi9505123-ai.github.io/MODIL/
pause
exit /b 0
:err
echo ❌ تعذّر الرفع. تأكد من تسجيل الدخول ومن صلاحياتك على المستودع.
pause
