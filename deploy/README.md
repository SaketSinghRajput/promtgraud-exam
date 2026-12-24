# Hosting on AWS EC2 and publishing to the Chrome Web Store

Do the steps in order: the server address is built into the student extension.

## 1. EC2 (in the AWS console)
- Region: Asia Pacific (Mumbai). Image: Ubuntu 24.04. Size: t3.micro is enough for 150 students.
- Security group: 443 and 80 from anywhere, 22 from **your IP only**. Do not open 8787.
- Allocate an Elastic IP and attach it to the instance.
- Point a DNS A record (for example `exam.yourdomain.com`) at that IP.
- This costs money: the instance, its disk, and USD 0.005 per hour for the public IPv4
  address (https://aws.amazon.com/vpc/pricing/).

## 2. Server
    ssh -i your-key.pem ubuntu@exam.yourdomain.com
    git clone https://github.com/SaketSinghRajput/promtgraud-exam.git
    cd promtgraud-exam
    sudo bash deploy/setup-ec2.sh exam.yourdomain.com

The examiner password is printed once. Keep it.

Later updates: `git pull`, then run the same script again.
Forgotten password:

    sudo systemctl stop promptguard
    sudo -u promptguard env DATA_DIR=/var/lib/promptguard /snap/bin/node /opt/promptguard/server/server.js --reset-password

Copy the new password, press Ctrl+C, then `sudo systemctl start promptguard`.

Backup: copy `/var/lib/promptguard/state.json`. It holds personal data; keep it private.

## 3. Examiner
Open `https://exam.yourdomain.com/`, sign in, enter the test platform website and the college
email domain, choose the chatbots and limits, save. Give students the join code shown there.

## 4. Student extension for the Web Store (on your PC)
    node server/pack.js https://exam.yourdomain.com
    cd dist/student-extension
    C:\Windows\System32\tar.exe -a -c -f ..\PromptGuard-student.zip *

- Register a developer account (one-time fee; its email cannot be changed later).
- Upload the zip. Choose visibility **Unlisted**: only people with the link can install it.
- Privacy policy field: `https://exam.yourdomain.com/privacy` (fill in the blanks in
  `server/public/privacy.html` first, and have a lawyer read it).
- Expect review to take days, possibly weeks: the extension asks for access to all websites.
- Every change to the extension needs a higher version in `manifest.json` and a new review.

Text for the review form:
- Single purpose: limits and records the use of AI chatbots while a student is in a college test.
- All websites: the examiner chooses the test website at run time, and AI sites must be blocked
  wherever they appear.
- cookies: keeps the student signed in to the allowed chatbot inside the side panel.
- declarativeNetRequest: blocks AI sites and allows the chosen chatbot in the side panel.
- scripting: adds the exam guard to test pages. storage: keeps limits and counts.
  alarms: syncs with the exam server.

## Before the first real exam
- Server changes are picked up by the clone only after they are pushed to GitHub.
- Rehearse with as many sign-ins at once as your class has. A whole class often shares one
  internet address.
- One server holds one exam setup (one examiner password, one join code).
