# rehub on Kubernetes

Manifests for `kubectl apply -k deploy/k8s`. Step-by-step guide:
[doc/deployment/kubernetes.md](../../doc/deployment/kubernetes.md).

Манифесты для `kubectl apply -k deploy/k8s`. Пошаговая инструкция:
[doc/deployment/kubernetes.ru.md](../../doc/deployment/kubernetes.ru.md).

Short version:

```bash
# 1. Edit config.env (public URL, login page) and the image tag in kustomization.yaml
kubectl apply -f deploy/k8s/namespace.yaml
kubectl -n rehub create secret generic rehub-secrets \
    --from-literal=STF_SECRET="$(openssl rand -hex 32)" \
    --from-literal=ZMQ_SECRET="$(openssl rand -hex 32)"
kubectl label node <node with USB devices> rehub.io/devices=true
kubectl apply -k deploy/k8s
kubectl -n rehub port-forward svc/rehub-gateway 8080:80
```
