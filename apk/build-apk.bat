@echo off
setlocal
cd /d "%~dp0"

if not defined JAVA_HOME (
  for /d %%D in ("C:\Program Files\Eclipse Adoptium\jdk-17*" "%LOCALAPPDATA%\Android\jdk\jdk-17*") do set "JAVA_HOME=%%D"
)
if not defined JAVA_HOME (
  echo Java 17 not found. Install Temurin JDK 17 first.
  pause & exit /b 1
)

set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\cmdline-tools\latest\bin;%ANDROID_HOME%\platform-tools;%PATH%"

echo === Installing Android SDK packages ===
call sdkmanager.bat --licenses < nul > nul 2>&1
call sdkmanager.bat "platform-tools" "platforms;android-34" "build-tools;34.0.0"

echo === Syncing Capacitor web assets ===
call npx cap sync android

echo === Building APK ===
cd android
call gradlew.bat assembleDebug --no-daemon
if errorlevel 1 (
  echo BUILD FAILED
  pause & exit /b 1
)

copy /Y "app\build\outputs\apk\debug\app-debug.apk" "..\moodle-aqsa-assistant.apk" > nul
echo.
echo APK ready: %~dp0moodle-aqsa-assistant.apk
pause
