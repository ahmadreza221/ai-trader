FROM python:3.12-slim

WORKDIR /usr/src/app

COPY scripts/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY scripts/ .

CMD [ "python", "scheduler.py" ]
