CPTAMS -> HRMS Sync (Standalone HR PC Package)
==============================================

1. Install Node.js LTS (v20+) on the HR Windows PC if not already installed:
   https://nodejs.org

2. Copy this entire "attendance-sync" folder to the HR PC (e.g. C:\attendance-sync).

3. Double-click "run-sync.bat" to install dependencies and run a test sync.

4. To auto-sync every 15 minutes in the background:
   Right-click "setup-task.bat" -> "Run as administrator".
   Logs are saved to "sync.log" in this folder.
